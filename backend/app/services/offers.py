"""Доменные операции с офферами, расчётом долей, diff и снимками потоков в БД."""

from datetime import UTC, datetime
import logging
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import StreamOfferSnapshot
from app.profiles import get_active_profile_id
from app.services.keitaro_ops import safe_int

logger = logging.getLogger(__name__)


def compute_offer_diff(
    before: list[dict[str, Any]],
    after: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Вычисляет структурированный diff «было → стало» по офферам и их долям."""
    before_map = {int(item["offer_id"]): item for item in before}
    after_map = {int(item["offer_id"]): item for item in after}
    ordered_ids: list[int] = [int(item["offer_id"]) for item in before]
    for item in after:
        oid = int(item["offer_id"])
        if oid not in before_map:
            ordered_ids.append(oid)

    diff: list[dict[str, Any]] = []
    for oid in ordered_ids:
        b = before_map.get(oid)
        a = after_map.get(oid)
        name = str((a or b or {}).get("name") or f"Offer #{oid}")
        if b is None and a is not None:
            change = "added"
        elif a is None and b is not None:
            change = "removed"
        elif b is not None and a is not None:
            if int(b.get("share", 0)) != int(a.get("share", 0)) or b.get("state") != a.get("state"):
                change = "changed"
            else:
                change = "unchanged"
        else:
            continue
        diff.append(
            {
                "offer_id": oid,
                "name": name,
                "change": change,
                "before_share": int(b["share"]) if b is not None else None,
                "after_share": int(a["share"]) if a is not None else None,
                "before_state": b.get("state") if b is not None else None,
                "after_state": a.get("state") if a is not None else None,
            }
        )
    return diff


def redistribute_shares_to_100(offers: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Пропорционально перераспределяет доли активных офферов до суммы ровно 100%."""
    if not offers:
        return []
    total = sum(int(o.get("share") or 0) for o in offers)
    result = [dict(o) for o in offers]
    if total <= 0:
        base = 100 // len(result)
        rem = 100 % len(result)
        for idx, item in enumerate(result):
            item["share"] = base + (1 if idx < rem else 0)
        return result

    allocated = 0
    remainders: list[tuple[int, float]] = []
    for idx, item in enumerate(result):
        exact = (100.0 * int(item.get("share") or 0)) / total
        floored = int(exact)
        item["share"] = floored
        allocated += floored
        remainders.append((idx, exact - floored))

    remainders.sort(key=lambda pair: pair[1], reverse=True)
    left = 100 - allocated
    for idx, _ in remainders[:left]:
        result[idx]["share"] += 1
    return result


def compute_stream_replacement(
    raw_offers: list[dict[str, Any]],
    *,
    source_offer_id: int,
    target_offer_id: int | None,
    offer_catalog: dict[int, dict[str, Any]],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], str | None]:
    """Строит before/after для потока при замене или отключении оффера. Возвращает (before, after, skip_reason)."""
    before: list[dict[str, Any]] = []
    for item in raw_offers:
        if not isinstance(item, dict):
            continue
        oid = safe_int(item.get("offer_id"))
        if oid is None:
            continue
        before.append(
            {
                "offer_id": oid,
                "name": str(offer_catalog.get(oid, {}).get("name") or item.get("name") or f"Offer #{oid}"),
                "share": safe_int(item.get("share"), 0) or 0,
                "state": str(item.get("state") or "active"),
            }
        )

    active_before = [o for o in before if o["state"] == "active"]
    source_item = next((o for o in active_before if o["offer_id"] == source_offer_id), None)
    if source_item is None:
        return before, [], None

    if target_offer_id is None:
        remaining = [dict(o) for o in active_before if o["offer_id"] != source_offer_id]
        if not remaining:
            return before, [], "Нельзя отключить единственный активный оффер в потоке"
        after = redistribute_shares_to_100(remaining)
        return before, after, None

    target_name = str(offer_catalog.get(target_offer_id, {}).get("name") or f"Offer #{target_offer_id}")
    existing_target = next((o for o in active_before if o["offer_id"] == target_offer_id), None)
    if existing_target is not None:
        merged: list[dict[str, Any]] = []
        for o in active_before:
            if o["offer_id"] == source_offer_id:
                continue
            item = dict(o)
            if item["offer_id"] == target_offer_id:
                item["share"] += source_item["share"]
            merged.append(item)
        after = redistribute_shares_to_100(merged)
    else:
        after = []
        for o in active_before:
            if o["offer_id"] == source_offer_id:
                after.append(
                    {
                        "offer_id": target_offer_id,
                        "name": target_name,
                        "share": o["share"],
                        "state": "active",
                    }
                )
            else:
                after.append(dict(o))
        after = redistribute_shares_to_100(after)

    return before, after, None


async def upsert_stream_snapshots(
    db: AsyncSession,
    *,
    campaign_id: int,
    stream_id: int,
    offers: list[dict[str, Any]],
    profile_id: str | None = None,
    commit: bool = True,
    preloaded_existing: dict[int, StreamOfferSnapshot] | None = None,
) -> None:
    """Обновляет локальный снимок известных офферов потока в PostgreSQL с дедупликацией offer_id."""
    resolved_profile = (profile_id or get_active_profile_id()).strip() or "default"
    deduped: dict[int, dict[str, Any]] = {}
    for item in offers:
        oid = safe_int(item.get("offer_id"))
        if oid is not None:
            deduped[oid] = item

    if not deduped:
        return

    now = datetime.now(UTC)
    if preloaded_existing is not None:
        existing = preloaded_existing
    else:
        rows = (
            await db.scalars(
                select(StreamOfferSnapshot).where(
                    StreamOfferSnapshot.profile_id == resolved_profile,
                    StreamOfferSnapshot.stream_id == stream_id,
                )
            )
        ).all()
        existing = {row.offer_id: row for row in rows}

    for oid, item in deduped.items():
        name = str(item.get("name") or f"Offer #{oid}")[:255]
        share = safe_int(item.get("share"), 0) or 0
        if oid in existing:
            snap = existing[oid]
            snap.campaign_id = campaign_id
            snap.offer_name = name
            snap.last_share = share
            snap.last_seen_at = now
        else:
            snap = StreamOfferSnapshot(
                profile_id=resolved_profile,
                campaign_id=campaign_id,
                stream_id=stream_id,
                offer_id=oid,
                offer_name=name,
                last_share=share,
                last_seen_at=now,
            )
            db.add(snap)
            existing[oid] = snap

    if commit:
        try:
            await db.commit()
        except Exception as exc:
            logger.warning("Не удалось сохранить снимки потока #%d: %s", stream_id, exc)
            await db.rollback()


async def delete_campaign_snapshots(db: AsyncSession, campaign_id: int, profile_id: str | None = None) -> None:
    """Удаляет снимки потоков при удалении кампании."""
    resolved_profile = (profile_id or get_active_profile_id()).strip() or "default"
    try:
        await db.execute(
            delete(StreamOfferSnapshot).where(
                StreamOfferSnapshot.profile_id == resolved_profile,
                StreamOfferSnapshot.campaign_id == campaign_id,
            )
        )
        await db.commit()
    except Exception as exc:
        logger.warning("Не удалось удалить снимки кампании #%d: %s", campaign_id, exc)
        await db.rollback()


async def delete_stream_snapshots(db: AsyncSession, stream_id: int, profile_id: str | None = None) -> None:
    """Удаляет снимки потока при его удалении."""
    resolved_profile = (profile_id or get_active_profile_id()).strip() or "default"
    try:
        await db.execute(
            delete(StreamOfferSnapshot).where(
                StreamOfferSnapshot.profile_id == resolved_profile,
                StreamOfferSnapshot.stream_id == stream_id,
            )
        )
        await db.commit()
    except Exception as exc:
        logger.warning("Не удалось удалить снимки потока #%d: %s", stream_id, exc)
        await db.rollback()

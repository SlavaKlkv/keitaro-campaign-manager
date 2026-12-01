"""Use-case слой потоков кампании: чтение, sync снимков, reorder и обновление офферов."""

import asyncio
import logging
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.concurrency import configuration_version
from app.config import Settings
from app.database import log_operation
from app.exceptions import ConflictError, NotFoundError, ValidationAppError
from app.guarded_client import snapshot_versions
from app.health_audit import audit_campaign_streams
from app.keitaro import KeitaroClientProtocol, KeitaroError
from app.keitaro_helpers import extract_rows
from app.models import StreamOfferSnapshot
from app.profiles import get_active_profile_id
from app.schemas import (
    CampaignStreamsResponse,
    StreamFilterItem,
    StreamInfo,
    StreamOfferItem,
    StreamReorderRequest,
    StreamReorderResponse,
    UpdateStreamOffersRequest,
    UpdateStreamOffersResponse,
)
from app.services.keitaro_ops import gather_bounded, safe_int, to_campaign_summary
from app.services.offers import compute_offer_diff, upsert_stream_snapshots

logger = logging.getLogger(__name__)


def build_stream_infos_from_keitaro(
    *,
    campaign_id: int,
    raw_stream_rows: list[dict[str, Any]],
    offer_catalog: dict[int, dict[str, Any]],
    snapshots_by_stream: dict[int, list[StreamOfferSnapshot]],
) -> tuple[list[StreamInfo], dict[int, list[dict[str, Any]]]]:
    """Собирает StreamInfo и словарь офферов для последующей синхронизации снимков.

    Синхронизация PostgreSQL сюда не входит: только формирование ответа и данных для sync.
    """
    streams: list[StreamInfo] = []
    pending_sync: dict[int, list[dict[str, Any]]] = {}

    for row in raw_stream_rows:
        stream_id = safe_int(row.get("id"))
        if stream_id is None:
            continue
        raw_filters_val = row.get("filters")
        raw_filters: list[Any] = raw_filters_val if isinstance(raw_filters_val, list) else []
        filters = [
            StreamFilterItem(name=str(f.get("name", "")), mode=f.get("mode"), payload=f.get("payload"))
            for f in raw_filters
            if isinstance(f, dict)
        ]
        raw_offers_val = row.get("offers")
        raw_offers: list[Any] = raw_offers_val if isinstance(raw_offers_val, list) else []
        offers: list[StreamOfferItem] = []
        current_offer_dicts: list[dict[str, Any]] = []
        current_offer_ids: set[int] = set()
        for item in raw_offers:
            if not isinstance(item, dict):
                continue
            oid = safe_int(item.get("offer_id"))
            if oid is None:
                continue
            current_offer_ids.add(oid)
            catalog_entry = offer_catalog.get(oid, {})
            offer_name = str(catalog_entry.get("name") or item.get("name") or f"Offer #{oid}")
            share = safe_int(item.get("share"), 0) or 0
            current_offer_dicts.append({"offer_id": oid, "name": offer_name, "share": share})
            raw_country = catalog_entry.get("country")
            offers.append(
                StreamOfferItem(
                    offer_id=oid,
                    name=offer_name,
                    share=share,
                    state=str(item.get("state") or "active"),
                    country=[str(c) for c in raw_country] if isinstance(raw_country, list) else [],
                    removed_externally=False,
                )
            )
        if row.get("schema") == "landings":
            known_snapshots = snapshots_by_stream.get(stream_id, [])
            for snap in known_snapshots:
                if snap.offer_id not in current_offer_ids:
                    catalog_entry = offer_catalog.get(snap.offer_id, {})
                    raw_country = catalog_entry.get("country")
                    offers.append(
                        StreamOfferItem(
                            offer_id=snap.offer_id,
                            name=str(catalog_entry.get("name") or snap.offer_name or f"Offer #{snap.offer_id}"),
                            share=0,
                            state="removed",
                            country=[str(c) for c in raw_country] if isinstance(raw_country, list) else [],
                            removed_externally=True,
                        )
                    )
            if current_offer_dicts:
                pending_sync[stream_id] = current_offer_dicts
        streams.append(
            StreamInfo(
                id=stream_id,
                campaign_id=safe_int(row.get("campaign_id"), campaign_id) or campaign_id,
                name=str(row.get("name") or f"Stream #{stream_id}"),
                type=row.get("type"),
                position=safe_int(row.get("position")),
                weight=safe_int(row.get("weight")),
                schema=row.get("schema"),
                action_type=row.get("action_type"),
                action_payload=row.get("action_payload"),
                state=row.get("state"),
                filters=filters,
                offers=offers,
            )
        )
    streams.sort(key=lambda s: (s.position if s.position is not None else 9999, s.id))
    return streams, pending_sync


async def sync_landing_stream_offer_snapshots(
    db: AsyncSession,
    *,
    campaign_id: int,
    pending_sync: dict[int, list[dict[str, Any]]],
    existing_by_stream: dict[int, dict[int, StreamOfferSnapshot]],
    profile_id: str,
) -> None:
    """Отдельно от ответа API обновляет локальные снимки офферов landings-потоков."""
    if not pending_sync:
        return
    for stream_id, offers in pending_sync.items():
        await upsert_stream_snapshots(
            db,
            campaign_id=campaign_id,
            stream_id=stream_id,
            offers=offers,
            profile_id=profile_id,
            commit=False,
            preloaded_existing=existing_by_stream.setdefault(stream_id, {}),
        )
    try:
        await db.commit()
    except Exception as exc:
        logger.warning("Не удалось зафиксировать снимки кампании #%d: %s", campaign_id, exc)
        await db.rollback()


async def get_campaign_streams_service(
    campaign_id: int,
    db: AsyncSession,
    client: KeitaroClientProtocol,
    settings: Settings,
) -> CampaignStreamsResponse:
    """Загружает кампанию и потоки из Keitaro; синхронизацию снимков выполняет отдельно от сборки ответа."""
    campaign_raw, streams_raw, offers_raw = await asyncio.gather(
        client.get_campaign(campaign_id), client.list_campaign_streams(campaign_id), client.list_offers()
    )
    if not isinstance(campaign_raw, dict) or campaign_raw.get("id") is None:
        raise NotFoundError("Кампания не найдена в Keitaro")
    offer_catalog: dict[int, dict[str, Any]] = {
        int(row["id"]): row for row in extract_rows(offers_raw) if row.get("id") is not None
    }
    raw_stream_rows = extract_rows(streams_raw)
    health = audit_campaign_streams(raw_stream_rows, offer_catalog)
    active_profile = get_active_profile_id()
    all_snapshots = (
        await db.scalars(
            select(StreamOfferSnapshot)
            .where(StreamOfferSnapshot.profile_id == active_profile, StreamOfferSnapshot.campaign_id == campaign_id)
            .order_by(StreamOfferSnapshot.id)
        )
    ).all()
    snapshots_by_stream: dict[int, list[StreamOfferSnapshot]] = {}
    existing_by_stream: dict[int, dict[int, StreamOfferSnapshot]] = {}
    for snap in all_snapshots:
        snapshots_by_stream.setdefault(snap.stream_id, []).append(snap)
        existing_by_stream.setdefault(snap.stream_id, {})[snap.offer_id] = snap

    streams, pending_sync = build_stream_infos_from_keitaro(
        campaign_id=campaign_id,
        raw_stream_rows=raw_stream_rows,
        offer_catalog=offer_catalog,
        snapshots_by_stream=snapshots_by_stream,
    )
    await sync_landing_stream_offer_snapshots(
        db,
        campaign_id=campaign_id,
        pending_sync=pending_sync,
        existing_by_stream=existing_by_stream,
        profile_id=active_profile,
    )
    base_url = getattr(client, "base_url", None) or settings.keitaro_base_url
    return CampaignStreamsResponse(
        revision=configuration_version(campaign_raw, raw_stream_rows),
        campaign=to_campaign_summary(campaign_raw, base_url),
        streams=streams,
        health=health,
    )


async def reorder_campaign_streams_service(
    campaign_id: int,
    payload: StreamReorderRequest,
    db: AsyncSession,
    client: KeitaroClientProtocol,
) -> StreamReorderResponse:
    """Обновляет позиции (position = 1..N) потоков кампании в Keitaro."""
    streams_raw = await client.list_campaign_streams(campaign_id)
    existing_ids = {sid for row in extract_rows(streams_raw) if (sid := safe_int(row.get("id"))) is not None}
    missing = [sid for sid in payload.stream_ids if sid not in existing_ids]
    if missing:
        raise NotFoundError(f"Потоки {missing} не найдены в кампании #{campaign_id}")
    if set(payload.stream_ids) != existing_ids:
        raise ConflictError("Передайте полный список потоков кампании для изменения порядка")
    try:
        await gather_bounded(
            [
                client.update_stream(stream_id, {"position": index})
                for index, stream_id in enumerate(payload.stream_ids, start=1)
            ],
            limit=8,
        )
    except KeitaroError as exc:
        await log_operation(
            db,
            operation="stream.reorder",
            resource_type="campaign",
            resource_id=campaign_id,
            summary=f"Ошибка изменения порядка потоков кампании #{campaign_id}",
            status="error",
            details={"campaign_id": campaign_id, "stream_ids": payload.stream_ids, "error": exc.message},
        )
        raise
    await log_operation(
        db,
        operation="stream.reorder",
        resource_type="campaign",
        resource_id=campaign_id,
        summary=f"Обновлён порядок потоков кампании #{campaign_id}: {payload.stream_ids}",
        status="success",
        details={"campaign_id": campaign_id, "stream_ids": payload.stream_ids},
    )
    return StreamReorderResponse(
        revision=(await snapshot_versions(client, [campaign_id]))[campaign_id],
        campaign_id=campaign_id,
        stream_ids=payload.stream_ids,
        updated=True,
    )


async def update_stream_offers_service(
    campaign_id: int,
    stream_id: int,
    payload: UpdateStreamOffersRequest,
    db: AsyncSession,
    client: KeitaroClientProtocol,
) -> UpdateStreamOffersResponse:
    """Обновляет офферы потока в Keitaro, пишет diff в журнал и обновляет локальные снимки."""
    streams_raw, offers_raw = await asyncio.gather(client.list_campaign_streams(campaign_id), client.list_offers())
    stream = next((row for row in extract_rows(streams_raw) if safe_int(row.get("id")) == stream_id), None)
    if stream is None:
        raise NotFoundError("Поток не найден в указанной кампании")
    if stream.get("schema") != "landings":
        raise ConflictError("Редактирование офферов поддерживается только для потоков со схемой landings")
    offer_catalog: dict[int, dict[str, Any]] = {
        int(row["id"]): row for row in extract_rows(offers_raw) if row.get("id") is not None
    }
    unknown_ids = [item.offer_id for item in payload.offers if item.offer_id not in offer_catalog]
    if unknown_ids:
        raise ValidationAppError(f"Неизвестные offer_id: {unknown_ids}")
    raw_stream_offers = stream.get("offers")
    stream_offers: list[Any] = raw_stream_offers if isinstance(raw_stream_offers, list) else []
    before_offers: list[dict[str, Any]] = []
    for item in stream_offers:
        if not isinstance(item, dict):
            continue
        oid = safe_int(item.get("offer_id"))
        if oid is None:
            continue
        before_offers.append(
            {
                "offer_id": oid,
                "name": str(offer_catalog.get(oid, {}).get("name") or item.get("name") or f"Offer #{oid}"),
                "share": safe_int(item.get("share"), 0) or 0,
                "state": str(item.get("state") or "active"),
            }
        )
    after_offers: list[dict[str, Any]] = [
        {
            "offer_id": item.offer_id,
            "name": str(offer_catalog.get(item.offer_id, {}).get("name") or f"Offer #{item.offer_id}"),
            "share": item.share,
            "state": item.state,
        }
        for item in payload.offers
    ]
    diff = compute_offer_diff(before_offers, after_offers)
    keitaro_offers = [{"offer_id": item.offer_id, "share": item.share, "state": item.state} for item in payload.offers]
    try:
        updated = await client.update_stream(stream_id, {"offers": keitaro_offers})
    except KeitaroError as exc:
        await log_operation(
            db,
            operation="stream.offers.update",
            resource_type="stream",
            resource_id=stream_id,
            summary=f"Ошибка обновления офферов потока #{stream_id} (кампания #{campaign_id}): {exc.message}",
            status="error",
            details={
                "campaign_id": campaign_id,
                "stream_id": stream_id,
                "offers": keitaro_offers,
                "before": before_offers,
                "after": after_offers,
                "diff": diff,
            },
        )
        raise
    await upsert_stream_snapshots(db, campaign_id=campaign_id, stream_id=stream_id, offers=before_offers + after_offers)
    await log_operation(
        db,
        operation="stream.offers.update",
        resource_type="stream",
        resource_id=stream_id,
        summary=f"Обновлены офферы потока #{stream_id} кампании #{campaign_id} ({len(keitaro_offers)} шт.)",
        status="success",
        details={
            "campaign_id": campaign_id,
            "stream_id": stream_id,
            "offers": keitaro_offers,
            "before": before_offers,
            "after": after_offers,
            "diff": diff,
        },
    )
    return UpdateStreamOffersResponse(
        revision=(await snapshot_versions(client, [campaign_id]))[campaign_id],
        campaign_id=campaign_id,
        stream_id=stream_id,
        offers=payload.offers,
        updated=isinstance(updated, dict) or updated is None,
    )

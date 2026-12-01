"""Массовые операции: offers."""

import asyncio
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.database import log_operation
from app.exceptions import ValidationAppError
from app.guarded_client import validate_write_targets
from app.keitaro import KeitaroClientProtocol, KeitaroError
from app.keitaro_helpers import extract_rows
from app.schemas import (
    BulkOfferReplaceApplyResponse,
    BulkOfferReplaceApplyResult,
    BulkOfferReplaceRequest,
    BulkReplaceStreamPreview,
    BulkReplaceStreamSkipped,
)
from app.services.keitaro_ops import (
    fetch_all_campaigns,
    gather_bounded,
    safe_int,
)
from app.services.offers import (
    compute_offer_diff,
    compute_stream_replacement,
    upsert_stream_snapshots,
)


async def collect_replace_plan(
    payload: BulkOfferReplaceRequest, client: KeitaroClientProtocol
) -> tuple[list[BulkReplaceStreamPreview], list[BulkReplaceStreamSkipped], dict[int, dict[str, Any]]]:
    """Собирает план массовой замены или отключения оффера по всем кампаниям."""
    all_campaigns, offers_raw = await asyncio.gather(fetch_all_campaigns(client), client.list_offers())
    offer_catalog: dict[int, dict[str, Any]] = {
        int(r["id"]): r for r in extract_rows(offers_raw) if r.get("id") is not None
    }
    if payload.source_offer_id not in offer_catalog:
        raise ValidationAppError(f"Исходный оффер #{payload.source_offer_id} не найден")
    if payload.target_offer_id is not None and payload.target_offer_id not in offer_catalog:
        raise ValidationAppError(f"Целевой оффер #{payload.target_offer_id} не найден")
    target_cids = set(payload.campaign_ids) if payload.campaign_ids else None
    campaigns = [r for r in all_campaigns if target_cids is None or int(r["id"]) in target_cids]

    async def _fetch_streams(cid: int) -> tuple[int, list[dict[str, Any]]]:
        try:
            rows = await client.list_campaign_streams(cid)
            return (cid, extract_rows(rows))
        except KeitaroError:
            return (cid, [])

    fetched = await gather_bounded([_fetch_streams(int(c["id"])) for c in campaigns], limit=8)
    streams_by_cid = dict(fetched)
    affected: list[BulkReplaceStreamPreview] = []
    skipped: list[BulkReplaceStreamSkipped] = []
    for cmp_row in campaigns:
        cid = int(cmp_row["id"])
        cname = str(cmp_row.get("name") or f"Campaign #{cid}")
        for stream in streams_by_cid.get(cid, []):
            sid = safe_int(stream.get("id"))
            if sid is None or stream.get("schema") != "landings":
                continue
            sname = str(stream.get("name") or f"Stream #{sid}")
            raw_offers_val = stream.get("offers")
            raw_offers: list[dict[str, Any]] = raw_offers_val if isinstance(raw_offers_val, list) else []
            before, after, skip_reason = compute_stream_replacement(
                raw_offers,
                source_offer_id=payload.source_offer_id,
                target_offer_id=payload.target_offer_id,
                offer_catalog=offer_catalog,
            )
            if skip_reason:
                skipped.append(
                    BulkReplaceStreamSkipped(
                        campaign_id=cid, campaign_name=cname, stream_id=sid, stream_name=sname, reason=skip_reason
                    )
                )
            elif after:
                affected.append(
                    BulkReplaceStreamPreview(
                        campaign_id=cid,
                        campaign_name=cname,
                        stream_id=sid,
                        stream_name=sname,
                        before=before,
                        after=after,
                        diff=compute_offer_diff(before, after),
                    )
                )
    return (affected, skipped, offer_catalog)


async def apply_bulk_offer_replace_service(
    payload: BulkOfferReplaceRequest, db: AsyncSession, client: KeitaroClientProtocol
) -> BulkOfferReplaceApplyResponse:
    """Применяет массовую замену/отключение оффера в Keitaro с записью diff в журнал операций."""
    affected, skipped, _ = await collect_replace_plan(payload, client)
    await validate_write_targets(client, [item.campaign_id for item in affected])
    results: list[BulkOfferReplaceApplyResult] = []
    for item in affected:
        keitaro_offers = [
            {"offer_id": int(o["offer_id"]), "share": int(o["share"]), "state": str(o["state"])} for o in item.after
        ]
        try:
            await client.update_stream(item.stream_id, {"offers": keitaro_offers})
            await upsert_stream_snapshots(
                db, campaign_id=item.campaign_id, stream_id=item.stream_id, offers=item.before + item.after
            )
            action_label = (
                f"замена #{payload.source_offer_id} → #{payload.target_offer_id}"
                if payload.target_offer_id is not None
                else f"отключение #{payload.source_offer_id}"
            )
            await log_operation(
                db,
                operation="bulk.offer.replace",
                resource_type="stream",
                resource_id=item.stream_id,
                summary=f"[Bulk] Поток #{item.stream_id} (кампания #{item.campaign_id}): {action_label}",
                status="success",
                details={
                    "campaign_id": item.campaign_id,
                    "stream_id": item.stream_id,
                    "source_offer_id": payload.source_offer_id,
                    "target_offer_id": payload.target_offer_id,
                    "offers": keitaro_offers,
                    "before": item.before,
                    "after": item.after,
                    "diff": item.diff,
                },
            )
            results.append(
                BulkOfferReplaceApplyResult(
                    campaign_id=item.campaign_id,
                    campaign_name=item.campaign_name,
                    stream_id=item.stream_id,
                    stream_name=item.stream_name,
                    status="success",
                )
            )
        except KeitaroError as exc:
            await log_operation(
                db,
                operation="bulk.offer.replace",
                resource_type="stream",
                resource_id=item.stream_id,
                summary=f"[Bulk] Ошибка обновления потока #{item.stream_id}: {exc.message}",
                status="error",
                details={
                    "campaign_id": item.campaign_id,
                    "stream_id": item.stream_id,
                    "before": item.before,
                    "after": item.after,
                    "diff": item.diff,
                },
            )
            results.append(
                BulkOfferReplaceApplyResult(
                    campaign_id=item.campaign_id,
                    campaign_name=item.campaign_name,
                    stream_id=item.stream_id,
                    stream_name=item.stream_name,
                    status="error",
                    error=exc.message,
                )
            )
    succeeded = sum(1 for r in results if r.status == "success")
    return BulkOfferReplaceApplyResponse(
        source_offer_id=payload.source_offer_id,
        target_offer_id=payload.target_offer_id,
        total_streams=len(results),
        succeeded=succeeded,
        failed=len(results) - succeeded,
        results=results,
        skipped_streams=skipped,
    )

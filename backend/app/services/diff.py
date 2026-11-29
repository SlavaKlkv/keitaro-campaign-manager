"""Сервис сравнения кампаний по эталону (Drift Check) и выравнивания потоков."""

import asyncio
from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.database import log_operation
from app.keitaro import KeitaroClientProtocol, KeitaroError
from app.keitaro_helpers import extract_rows
from app.schemas import (
    CampaignDiffAlignItem,
    CampaignDiffAlignResponse,
    CampaignDiffRequest,
    CampaignDiffResponse,
    CampaignDiffTargetResult,
    StreamDriftItem,
)
from app.services.keitaro_ops import gather_bounded, normalize_stream_offers, safe_int
from app.services.offers import compute_offer_diff, upsert_stream_snapshots


def _sort_streams(streams: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return sorted(
        streams,
        key=lambda s: (
            pos if (pos := safe_int(s.get("position"))) is not None else 9999,
            safe_int(s.get("id"), 0) or 0,
        ),
    )


async def diff_campaigns_service(
    payload: CampaignDiffRequest,
    client: KeitaroClientProtocol,
) -> CampaignDiffResponse:
    """Сравнивает эталонную кампанию с целевыми и выявляет расхождения по потокам, офферам и фильтрам."""
    try:
        ref_cmp, ref_streams_raw, offers_raw = await asyncio.gather(
            client.get_campaign(payload.reference_campaign_id),
            client.list_campaign_streams(payload.reference_campaign_id),
            client.list_offers(),
        )
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    if not isinstance(ref_cmp, dict) or ref_cmp.get("id") is None:
        raise HTTPException(
            status_code=404,
            detail=f"Эталонная кампания #{payload.reference_campaign_id} не найдена",
        )

    offer_catalog: dict[int, dict[str, Any]] = {
        int(row["id"]): row for row in extract_rows(offers_raw) if row.get("id") is not None
    }
    ref_streams = _sort_streams(extract_rows(ref_streams_raw))

    async def _fetch_target(target_id: int) -> tuple[int, Any, Any]:
        tgt_cmp, tgt_streams_raw = await asyncio.gather(
            client.get_campaign(target_id),
            client.list_campaign_streams(target_id),
        )
        return target_id, tgt_cmp, tgt_streams_raw

    try:
        fetched_targets = await gather_bounded(
            [_fetch_target(target_id) for target_id in payload.target_campaign_ids],
            limit=8,
        )
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    targets_results: list[CampaignDiffTargetResult] = []
    for target_id, tgt_cmp, tgt_streams_raw in fetched_targets:
        tgt_name = (
            str(tgt_cmp.get("name") or f"Campaign #{target_id}") if isinstance(tgt_cmp, dict) else f"#{target_id}"
        )
        tgt_streams = _sort_streams(extract_rows(tgt_streams_raw))

        max_len = max(len(ref_streams), len(tgt_streams))
        differences: list[StreamDriftItem] = []
        in_sync = True
        for idx in range(max_len):
            ref_s = ref_streams[idx] if idx < len(ref_streams) else None
            tgt_s = tgt_streams[idx] if idx < len(tgt_streams) else None
            if ref_s is not None and tgt_s is None:
                in_sync = False
                differences.append(
                    StreamDriftItem(
                        stream_index=idx + 1,
                        stream_name=str(ref_s.get("name") or f"Stream #{idx + 1}"),
                        status="missing_in_target",
                        details="Поток отсутствует в целевой кампании",
                    )
                )
            elif ref_s is None and tgt_s is not None:
                in_sync = False
                differences.append(
                    StreamDriftItem(
                        stream_index=idx + 1,
                        stream_name=str(tgt_s.get("name") or f"Stream #{idx + 1}"),
                        status="extra_in_target",
                        details="Лишний поток в целевой кампании",
                    )
                )
            elif ref_s is not None and tgt_s is not None:
                ref_schema = str(ref_s.get("schema") or "")
                tgt_schema = str(tgt_s.get("schema") or "")
                stream_name = str(ref_s.get("name") or tgt_s.get("name") or f"Stream #{idx + 1}")
                if ref_schema != tgt_schema:
                    in_sync = False
                    differences.append(
                        StreamDriftItem(
                            stream_index=idx + 1,
                            stream_name=stream_name,
                            status="drift",
                            details=f"Разные схемы потока: эталон '{ref_schema}' ≠ цель '{tgt_schema}'",
                        )
                    )
                elif ref_schema == "landings":
                    ref_offers = normalize_stream_offers(ref_s, offer_catalog)
                    tgt_offers = normalize_stream_offers(tgt_s, offer_catalog)
                    offer_diff = compute_offer_diff(tgt_offers, ref_offers)
                    has_changes = any(d["change"] != "unchanged" for d in offer_diff)
                    if has_changes:
                        in_sync = False
                        differences.append(
                            StreamDriftItem(
                                stream_index=idx + 1,
                                stream_name=stream_name,
                                status="drift",
                                details="Расхождение в составе или долях офферов",
                                offer_diff=offer_diff,
                            )
                        )
                    else:
                        differences.append(
                            StreamDriftItem(
                                stream_index=idx + 1,
                                stream_name=stream_name,
                                status="in_sync",
                                details="Офферы и доли совпадают с эталоном",
                            )
                        )
                else:
                    ref_url = str(ref_s.get("action_payload") or "")
                    tgt_url = str(tgt_s.get("action_payload") or "")
                    if ref_url != tgt_url:
                        in_sync = False
                        differences.append(
                            StreamDriftItem(
                                stream_index=idx + 1,
                                stream_name=stream_name,
                                status="drift",
                                details=f"URL редиректа отличается: эталон '{ref_url}' ≠ цель '{tgt_url}'",
                            )
                        )
                    else:
                        differences.append(
                            StreamDriftItem(
                                stream_index=idx + 1,
                                stream_name=stream_name,
                                status="in_sync",
                                details="Redirect URL совпадает с эталоном",
                            )
                        )

        targets_results.append(
            CampaignDiffTargetResult(
                campaign_id=target_id,
                campaign_name=tgt_name,
                in_sync=in_sync,
                differences=differences,
            )
        )

    return CampaignDiffResponse(
        reference_campaign_id=payload.reference_campaign_id,
        reference_campaign_name=str(ref_cmp.get("name") or f"Campaign #{payload.reference_campaign_id}"),
        targets=targets_results,
    )


async def align_campaigns_service(
    payload: CampaignDiffRequest,
    db: Session,
    client: KeitaroClientProtocol,
) -> CampaignDiffAlignResponse:
    """Выравнивает состав и доли офферов (landings-потоков) целевых кампаний по эталонной кампании."""
    try:
        ref_streams_raw, offers_raw = await asyncio.gather(
            client.list_campaign_streams(payload.reference_campaign_id),
            client.list_offers(),
        )
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    offer_catalog: dict[int, dict[str, Any]] = {
        int(row["id"]): row for row in extract_rows(offers_raw) if row.get("id") is not None
    }
    ref_landings = [s for s in _sort_streams(extract_rows(ref_streams_raw)) if s.get("schema") == "landings"]
    if not ref_landings:
        raise HTTPException(
            status_code=400,
            detail="В эталонной кампании нет потоков со схемой landings для выравнивания",
        )

    async def _fetch_target_or_error(
        target_id: int,
    ) -> tuple[int, Any, Any, str | None]:
        try:
            tgt_cmp, tgt_streams_raw = await asyncio.gather(
                client.get_campaign(target_id),
                client.list_campaign_streams(target_id),
            )
            return target_id, tgt_cmp, tgt_streams_raw, None
        except KeitaroError as exc:
            return target_id, None, None, exc.message

    fetched = await gather_bounded(
        [_fetch_target_or_error(target_id) for target_id in payload.target_campaign_ids],
        limit=8,
    )

    results: list[CampaignDiffAlignItem] = []
    for target_id, tgt_cmp, tgt_streams_raw, fetch_error in fetched:
        if fetch_error is not None:
            results.append(
                CampaignDiffAlignItem(
                    campaign_id=target_id,
                    campaign_name=f"Campaign #{target_id}",
                    updated_streams=0,
                    status="error",
                    error=fetch_error,
                )
            )
            continue

        tgt_name = (
            str(tgt_cmp.get("name") or f"Campaign #{target_id}")
            if isinstance(tgt_cmp, dict)
            else f"Campaign #{target_id}"
        )
        tgt_landings = [
            s
            for s in _sort_streams(extract_rows(tgt_streams_raw))
            if s.get("schema") == "landings" and s.get("id") is not None
        ]
        try:
            updated_count = 0
            for idx, tgt_stream in enumerate(tgt_landings):
                ref_stream = ref_landings[min(idx, len(ref_landings) - 1)]
                ref_offers_raw = ref_stream.get("offers")
                if not isinstance(ref_offers_raw, list) or not ref_offers_raw:
                    continue
                clean_offers: list[dict[str, Any]] = [
                    {
                        "offer_id": oid,
                        "share": safe_int(o.get("share"), 0) or 0,
                        "state": str(o.get("state") or "active"),
                    }
                    for o in ref_offers_raw
                    if isinstance(o, dict) and (oid := safe_int(o.get("offer_id"))) is not None
                ]
                tgt_stream_id = int(tgt_stream["id"])
                await client.update_stream(tgt_stream_id, {"offers": clean_offers})
                snapshot_offers = [
                    {
                        "offer_id": item["offer_id"],
                        "name": str(
                            offer_catalog.get(item["offer_id"], {}).get("name") or f"Offer #{item['offer_id']}"
                        ),
                        "share": item["share"],
                    }
                    for item in clean_offers
                ]
                upsert_stream_snapshots(
                    db,
                    campaign_id=target_id,
                    stream_id=tgt_stream_id,
                    offers=snapshot_offers,
                )
                updated_count += 1
            results.append(
                CampaignDiffAlignItem(
                    campaign_id=target_id,
                    campaign_name=tgt_name,
                    updated_streams=updated_count,
                    status="success",
                )
            )
        except KeitaroError as exc:
            results.append(
                CampaignDiffAlignItem(
                    campaign_id=target_id,
                    campaign_name=tgt_name,
                    updated_streams=0,
                    status="error",
                    error=exc.message,
                )
            )

    succeeded = sum(1 for r in results if r.status == "success")
    failed = len(results) - succeeded
    log_operation(
        db,
        operation="bulk.campaign.align",
        resource_type="campaign",
        resource_id=payload.reference_campaign_id,
        summary=(
            f"[Diff Align] Выравнивание по эталону #{payload.reference_campaign_id}: "
            f"успешно {succeeded} из {len(results)}"
        ),
        status="success" if failed == 0 else "error",
        details={
            "reference_campaign_id": payload.reference_campaign_id,
            "target_campaign_ids": payload.target_campaign_ids,
            "succeeded": succeeded,
            "failed": failed,
        },
    )
    return CampaignDiffAlignResponse(
        reference_campaign_id=payload.reference_campaign_id,
        total=len(results),
        succeeded=succeeded,
        failed=failed,
        results=results,
    )

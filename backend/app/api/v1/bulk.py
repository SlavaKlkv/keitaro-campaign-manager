"""Роутер массовых операций: Bulk Create, Clone to GEOs, Bulk Offer Replace."""

import asyncio
from copy import deepcopy
import csv
import io
import json
import secrets
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.orm import Session

from app.api.v1.campaigns import (
    apply_campaign_name_prefix,
    compute_offer_diff,
    upsert_stream_snapshots,
)
from app.config import get_settings
from app.database import get_db, log_operation
from app.deps import get_keitaro_client
from app.keitaro import KeitaroClient, KeitaroError
from app.keitaro_helpers import build_keitaro_campaign_url, build_tracking_url, extract_rows
from app.schemas import (
    BulkCampaignCleanupApplyResponse,
    BulkCampaignCleanupItem,
    BulkCampaignCleanupPreviewResponse,
    BulkCampaignCleanupRequest,
    BulkCampaignCreateRequest,
    BulkCampaignCreateResponse,
    BulkCampaignResultItem,
    BulkCampaignStateItem,
    BulkCampaignStateRequest,
    BulkCampaignStateResponse,
    BulkDomainSwapApplyResponse,
    BulkDomainSwapItem,
    BulkDomainSwapPreviewResponse,
    BulkDomainSwapRequest,
    BulkOfferReplaceApplyResponse,
    BulkOfferReplaceApplyResult,
    BulkOfferReplacePreviewResponse,
    BulkOfferReplaceRequest,
    BulkReplaceStreamPreview,
    BulkReplaceStreamSkipped,
    BulkStreamUpdateApplyResponse,
    BulkStreamUpdateItem,
    BulkStreamUpdatePreviewResponse,
    BulkStreamUpdateRequest,
    CampaignDiffAlignItem,
    CampaignDiffAlignResponse,
    CampaignDiffRequest,
    CampaignDiffResponse,
    CampaignDiffTargetResult,
    CloneGeoResultItem,
    CloneGeosRequest,
    CloneGeosResponse,
    StreamDriftItem,
)

router = APIRouter(prefix="/campaigns", tags=["bulk"])


def _redistribute_shares_to_100(offers: list[dict[str, Any]]) -> list[dict[str, Any]]:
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


def _compute_stream_replacement(
    raw_offers: list[dict[str, Any]],
    *,
    source_offer_id: int,
    target_offer_id: int | None,
    offer_catalog: dict[int, dict[str, Any]],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], str | None]:
    """Строит before/after для потока при замене или отключении оффера. Возвращает (before, after, skip_reason)."""
    before: list[dict[str, Any]] = [
        {
            "offer_id": int(item["offer_id"]),
            "name": str(
                offer_catalog.get(int(item["offer_id"]), {}).get("name")
                or item.get("name")
                or f"Offer #{item['offer_id']}"
            ),
            "share": int(item.get("share") or 0),
            "state": str(item.get("state") or "active"),
        }
        for item in raw_offers
        if isinstance(item, dict) and item.get("offer_id") is not None
    ]

    active_before = [o for o in before if o["state"] == "active"]
    source_item = next((o for o in active_before if o["offer_id"] == source_offer_id), None)
    if source_item is None:
        return before, [], None

    if target_offer_id is None:
        remaining = [dict(o) for o in active_before if o["offer_id"] != source_offer_id]
        if not remaining:
            return before, [], "Нельзя отключить единственный активный оффер в потоке"
        after = _redistribute_shares_to_100(remaining)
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
        after = _redistribute_shares_to_100(merged)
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
        after = _redistribute_shares_to_100(after)

    return before, after, None


@router.post("/bulk", response_model=BulkCampaignCreateResponse)
async def bulk_create_campaigns(
    payload: BulkCampaignCreateRequest,
    db: Session = Depends(get_db),
    client: KeitaroClient = Depends(get_keitaro_client),
) -> BulkCampaignCreateResponse:
    """Массово создаёт кампании из списка (Название, GEO, Offer ID) с независимой обработкой строк."""
    settings = get_settings()
    try:
        domains_raw, groups_raw, sources_raw, offers_raw = await asyncio.gather(
            client.list_domains(),
            client.list_groups("campaigns"),
            client.list_traffic_sources(),
            client.list_offers(),
        )
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    domain_rows = extract_rows(domains_raw)
    group_rows = extract_rows(groups_raw)
    source_rows = extract_rows(sources_raw)
    offer_ids = {int(r["id"]) for r in extract_rows(offers_raw) if r.get("id") is not None}

    domain_row = next((r for r in domain_rows if str(r.get("id")) == str(payload.domain_id)), None)
    if domain_row is None:
        raise HTTPException(status_code=422, detail="Выбранный домен не найден в Keitaro")
    if not any(str(r.get("id")) == str(payload.group_id) for r in group_rows):
        raise HTTPException(status_code=422, detail="Выбранная группа кампаний не найдена в Keitaro")
    if not any(str(r.get("id")) == str(payload.traffic_source_id) for r in source_rows):
        raise HTTPException(status_code=422, detail="Выбранный источник трафика не найден в Keitaro")

    base_url = getattr(client, "base_url", None) or settings.keitaro_base_url
    results: list[BulkCampaignResultItem] = []

    for idx, item in enumerate(payload.items):
        effective_name = apply_campaign_name_prefix(item.name, settings.campaign_name_prefix)
        if item.offer_id not in offer_ids:
            err = f"Оффер #{item.offer_id} не найден в Keitaro"
            log_operation(
                db,
                operation="bulk.campaign.create",
                resource_type="campaign",
                resource_id=None,
                summary=f"[Bulk #{idx + 1}] Ошибка создания '{effective_name}': {err}",
                status="error",
                details={"country_code": item.country_code, "offer_id": item.offer_id},
            )
            results.append(
                BulkCampaignResultItem(
                    index=idx,
                    name=effective_name,
                    country_code=item.country_code,
                    offer_id=item.offer_id,
                    status="error",
                    error=err,
                )
            )
            continue

        alias = item.alias or f"cmp-{secrets.token_hex(4)}"
        campaign_id: int | None = None
        try:
            created = await client.create_campaign(
                {
                    "name": effective_name,
                    "alias": alias,
                    "type": "position",
                    "cost_type": "CPC",
                    "domain_id": payload.domain_id,
                    "group_id": payload.group_id,
                    "traffic_source_id": payload.traffic_source_id,
                    "state": "active",
                }
            )
            campaign_id = int(created["id"])
            await client.create_stream(
                {
                    "campaign_id": campaign_id,
                    "name": f"Geo {item.country_code}",
                    "type": "regular",
                    "position": 1,
                    "schema": "redirect",
                    "action_type": "http",
                    "action_payload": settings.safe_redirect_url,
                    "state": "active",
                    "filters": [{"name": "country", "mode": "accept", "payload": [item.country_code]}],
                }
            )
            await client.create_stream(
                {
                    "campaign_id": campaign_id,
                    "name": "Офферы",
                    "type": "default",
                    "position": 2,
                    "schema": "landings",
                    "action_type": "do_nothing",
                    "state": "active",
                    "offers": [{"offer_id": item.offer_id, "share": 100, "state": "active"}],
                }
            )
            resolved_alias = str(created.get("alias") or alias)
            resolved_name = str(created.get("name") or effective_name)
            log_operation(
                db,
                operation="bulk.campaign.create",
                resource_type="campaign",
                resource_id=campaign_id,
                summary=f"[Bulk] Создана кампания '{resolved_name}' (Geo {item.country_code}, оффер #{item.offer_id})",
                status="success",
                details={"country_code": item.country_code, "offer_id": item.offer_id},
            )
            results.append(
                BulkCampaignResultItem(
                    index=idx,
                    name=resolved_name,
                    country_code=item.country_code,
                    offer_id=item.offer_id,
                    status="success",
                    campaign_id=campaign_id,
                    tracking_url=build_tracking_url(domain_row.get("name"), resolved_alias),
                    keitaro_url=build_keitaro_campaign_url(base_url, campaign_id),
                )
            )
        except (KeitaroError, KeyError, TypeError, ValueError) as exc:
            if campaign_id is not None:
                try:
                    await client.disable_campaign(campaign_id)
                except KeitaroError:
                    pass
            detail = exc.message if isinstance(exc, KeitaroError) else "Ошибка ответа Keitaro"
            log_operation(
                db,
                operation="bulk.campaign.create",
                resource_type="campaign",
                resource_id=campaign_id,
                summary=f"[Bulk] Ошибка создания '{effective_name}': {detail}",
                status="error",
                details={"country_code": item.country_code, "offer_id": item.offer_id},
            )
            results.append(
                BulkCampaignResultItem(
                    index=idx,
                    name=effective_name,
                    country_code=item.country_code,
                    offer_id=item.offer_id,
                    status="error",
                    error=detail,
                )
            )

    succeeded = sum(1 for r in results if r.status == "success")
    return BulkCampaignCreateResponse(
        total=len(results),
        succeeded=succeeded,
        failed=len(results) - succeeded,
        results=results,
    )


@router.post("/{id}/clone-geos", response_model=CloneGeosResponse)
async def clone_campaign_to_geos(
    id: int,  # noqa: A002
    payload: CloneGeosRequest,
    db: Session = Depends(get_db),
    client: KeitaroClient = Depends(get_keitaro_client),
) -> CloneGeosResponse:
    """Клонирует настройки и потоки кампании на пачку GEO с заменой фильтра страны в Flow 1."""
    campaign_id = id
    settings = get_settings()
    try:
        source_campaign, source_streams_raw, domains_raw = await asyncio.gather(
            client.get_campaign(campaign_id),
            client.list_campaign_streams(campaign_id),
            client.list_domains(),
        )
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    if not isinstance(source_campaign, dict) or source_campaign.get("id") is None:
        raise HTTPException(status_code=404, detail="Исходная кампания не найдена")

    source_streams = sorted(
        extract_rows(source_streams_raw),
        key=lambda s: (int(s["position"]) if s.get("position") is not None else 9999, int(s.get("id") or 0)),
    )
    domain_rows = extract_rows(domains_raw)
    domain_row = next(
        (r for r in domain_rows if str(r.get("id")) == str(source_campaign.get("domain_id"))),
        None,
    )
    base_url = getattr(client, "base_url", None) or settings.keitaro_base_url
    source_name = str(source_campaign.get("name") or f"Campaign #{campaign_id}")

    results: list[CloneGeoResultItem] = []
    for geo in payload.country_codes:
        target_name = apply_campaign_name_prefix(f"{source_name}_{geo}", settings.campaign_name_prefix)
        alias = f"cmp-{secrets.token_hex(4)}"
        new_cid: int | None = None
        try:
            cmp_payload: dict[str, Any] = {
                "name": target_name,
                "alias": alias,
                "type": source_campaign.get("type") or "position",
                "cost_type": source_campaign.get("cost_type") or "CPC",
                "state": "active",
            }
            for key in ("domain_id", "group_id", "traffic_source_id"):
                if source_campaign.get(key) is not None:
                    cmp_payload[key] = int(source_campaign[key])

            created = await client.create_campaign(cmp_payload)
            new_cid = int(created["id"])

            geo_patched = False
            for idx, stream in enumerate(source_streams):
                stream_payload: dict[str, Any] = {
                    "campaign_id": new_cid,
                    "name": stream.get("name") or f"Stream {idx + 1}",
                    "type": stream.get("type") or "regular",
                    "position": stream.get("position") if stream.get("position") is not None else idx + 1,
                    "schema": stream.get("schema") or "landings",
                    "action_type": stream.get("action_type") or "do_nothing",
                    "state": stream.get("state") or "active",
                }
                if stream.get("action_payload") is not None:
                    stream_payload["action_payload"] = stream["action_payload"]

                filters = deepcopy(stream.get("filters") or [])
                is_geo_flow = (not geo_patched) and (
                    any(isinstance(f, dict) and f.get("name") == "country" for f in filters)
                    or stream.get("schema") == "redirect"
                )
                if is_geo_flow:
                    geo_patched = True
                    stream_payload["name"] = f"Geo {geo}"
                    replaced_filter = False
                    for f in filters:
                        if isinstance(f, dict) and f.get("name") == "country":
                            f["mode"] = f.get("mode") or "accept"
                            f["payload"] = [geo]
                            replaced_filter = True
                    if not replaced_filter:
                        filters.append({"name": "country", "mode": "accept", "payload": [geo]})
                if filters:
                    stream_payload["filters"] = filters

                if stream.get("schema") == "landings" and isinstance(stream.get("offers"), list):
                    stream_payload["offers"] = [
                        {
                            "offer_id": int(o["offer_id"]),
                            "share": int(o.get("share") or 0),
                            "state": str(o.get("state") or "active"),
                        }
                        for o in stream["offers"]
                        if isinstance(o, dict) and o.get("offer_id") is not None
                    ]

                await client.create_stream(stream_payload)

            resolved_alias = str(created.get("alias") or alias)
            resolved_name = str(created.get("name") or target_name)
            log_operation(
                db,
                operation="bulk.campaign.clone",
                resource_type="campaign",
                resource_id=new_cid,
                summary=f"Клонирована кампания #{campaign_id} → #{new_cid} '{resolved_name}' (Geo {geo})",
                status="success",
                details={"source_campaign_id": campaign_id, "country_code": geo},
            )
            results.append(
                CloneGeoResultItem(
                    country_code=geo,
                    status="success",
                    campaign_id=new_cid,
                    name=resolved_name,
                    tracking_url=build_tracking_url(
                        domain_row.get("name") if domain_row else source_campaign.get("domain"),
                        resolved_alias,
                    ),
                    keitaro_url=build_keitaro_campaign_url(base_url, new_cid),
                )
            )
        except (KeitaroError, KeyError, TypeError, ValueError) as exc:
            if new_cid is not None:
                try:
                    await client.disable_campaign(new_cid)
                except KeitaroError:
                    pass
            detail = exc.message if isinstance(exc, KeitaroError) else "Ошибка клонирования кампании"
            log_operation(
                db,
                operation="bulk.campaign.clone",
                resource_type="campaign",
                resource_id=new_cid,
                summary=f"Ошибка клонирования кампании #{campaign_id} на {geo}: {detail}",
                status="error",
                details={"source_campaign_id": campaign_id, "country_code": geo},
            )
            results.append(
                CloneGeoResultItem(
                    country_code=geo,
                    status="error",
                    name=target_name,
                    error=detail,
                )
            )

    succeeded = sum(1 for r in results if r.status == "success")
    return CloneGeosResponse(
        source_campaign_id=campaign_id,
        total=len(results),
        succeeded=succeeded,
        failed=len(results) - succeeded,
        results=results,
    )


async def _collect_replace_plan(
    payload: BulkOfferReplaceRequest,
    client: KeitaroClient,
) -> tuple[
    list[BulkReplaceStreamPreview],
    list[BulkReplaceStreamSkipped],
    dict[int, dict[str, Any]],
]:
    try:
        campaigns_raw, offers_raw = await asyncio.gather(
            client.list_campaigns(limit=200, offset=0),
            client.list_offers(),
        )
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    offer_catalog: dict[int, dict[str, Any]] = {
        int(r["id"]): r for r in extract_rows(offers_raw) if r.get("id") is not None
    }
    if payload.source_offer_id not in offer_catalog:
        raise HTTPException(status_code=422, detail=f"Исходный оффер #{payload.source_offer_id} не найден")
    if payload.target_offer_id is not None and payload.target_offer_id not in offer_catalog:
        raise HTTPException(status_code=422, detail=f"Целевой оффер #{payload.target_offer_id} не найден")

    target_cids = set(payload.campaign_ids) if payload.campaign_ids else None
    campaigns = [
        r
        for r in extract_rows(campaigns_raw)
        if r.get("id") is not None
        and r.get("state") != "deleted"
        and (target_cids is None or int(r["id"]) in target_cids)
    ]

    semaphore = asyncio.Semaphore(8)

    async def _fetch_streams(cid: int) -> tuple[int, list[dict[str, Any]]]:
        async with semaphore:
            try:
                rows = await client.list_campaign_streams(cid)
                return cid, extract_rows(rows)
            except KeitaroError:
                return cid, []

    fetched = await asyncio.gather(*(_fetch_streams(int(c["id"])) for c in campaigns))
    streams_by_cid = dict(fetched)

    affected: list[BulkReplaceStreamPreview] = []
    skipped: list[BulkReplaceStreamSkipped] = []

    for cmp_row in campaigns:
        cid = int(cmp_row["id"])
        cname = str(cmp_row.get("name") or f"Campaign #{cid}")
        for stream in streams_by_cid.get(cid, []):
            if stream.get("id") is None or stream.get("schema") != "landings":
                continue
            sid = int(stream["id"])
            sname = str(stream.get("name") or f"Stream #{sid}")
            raw_offers_val = stream.get("offers")
            raw_offers: list[dict[str, Any]] = raw_offers_val if isinstance(raw_offers_val, list) else []
            before, after, skip_reason = _compute_stream_replacement(
                raw_offers,
                source_offer_id=payload.source_offer_id,
                target_offer_id=payload.target_offer_id,
                offer_catalog=offer_catalog,
            )
            if skip_reason:
                skipped.append(
                    BulkReplaceStreamSkipped(
                        campaign_id=cid,
                        campaign_name=cname,
                        stream_id=sid,
                        stream_name=sname,
                        reason=skip_reason,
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

    return affected, skipped, offer_catalog


@router.post("/bulk-offer-replace/preview", response_model=BulkOfferReplacePreviewResponse)
async def preview_bulk_offer_replace(
    payload: BulkOfferReplaceRequest,
    client: KeitaroClient = Depends(get_keitaro_client),
) -> BulkOfferReplacePreviewResponse:
    """Предпросмотр массовой замены или отключения оффера во всех затронутых потоках."""
    affected, skipped, _ = await _collect_replace_plan(payload, client)
    return BulkOfferReplacePreviewResponse(
        source_offer_id=payload.source_offer_id,
        target_offer_id=payload.target_offer_id,
        affected_streams=affected,
        skipped_streams=skipped,
    )


@router.post("/bulk-offer-replace/apply", response_model=BulkOfferReplaceApplyResponse)
async def apply_bulk_offer_replace(
    payload: BulkOfferReplaceRequest,
    db: Session = Depends(get_db),
    client: KeitaroClient = Depends(get_keitaro_client),
) -> BulkOfferReplaceApplyResponse:
    """Применяет массовую замену/отключение оффера в Keitaro с записью diff в журнал операций."""
    affected, skipped, _ = await _collect_replace_plan(payload, client)
    results: list[BulkOfferReplaceApplyResult] = []

    for item in affected:
        keitaro_offers = [
            {"offer_id": int(o["offer_id"]), "share": int(o["share"]), "state": str(o["state"])} for o in item.after
        ]
        try:
            await client.update_stream(item.stream_id, {"offers": keitaro_offers})
            upsert_stream_snapshots(
                db,
                campaign_id=item.campaign_id,
                stream_id=item.stream_id,
                offers=item.before + item.after,
            )
            action_label = (
                f"замена #{payload.source_offer_id} → #{payload.target_offer_id}"
                if payload.target_offer_id is not None
                else f"отключение #{payload.source_offer_id}"
            )
            log_operation(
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
            log_operation(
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


@router.post("/bulk-state", response_model=BulkCampaignStateResponse)
async def bulk_update_campaign_state(
    payload: BulkCampaignStateRequest,
    db: Session = Depends(get_db),
    client: KeitaroClient = Depends(get_keitaro_client),
) -> BulkCampaignStateResponse:
    """Массово включает или ставит на паузу выбранные кампании."""
    try:
        campaigns_raw = await client.list_campaigns(limit=500, offset=0)
        name_by_id = {
            int(r["id"]): str(r.get("name") or f"Campaign #{r['id']}")
            for r in extract_rows(campaigns_raw)
            if r.get("id") is not None
        }
    except KeitaroError:
        name_by_id = {}

    unique_ids = list(dict.fromkeys(payload.campaign_ids))
    target_state = "active" if payload.action == "enable" else "disabled"
    results: list[BulkCampaignStateItem] = []

    for cid in unique_ids:
        cname = name_by_id.get(cid)
        try:
            if payload.action == "enable":
                res = await client.enable_campaign(cid)
            else:
                res = await client.disable_campaign(cid)
            resolved_state = str(res.get("state") or target_state) if isinstance(res, dict) else target_state
            results.append(
                BulkCampaignStateItem(
                    campaign_id=cid,
                    campaign_name=cname,
                    status="success",
                    state=resolved_state,
                )
            )
        except KeitaroError as exc:
            results.append(
                BulkCampaignStateItem(
                    campaign_id=cid,
                    campaign_name=cname,
                    status="error",
                    error=exc.message,
                )
            )

    succeeded = sum(1 for r in results if r.status == "success")
    failed = len(results) - succeeded
    log_operation(
        db,
        operation=f"bulk.campaign.{payload.action}",
        resource_type="campaign",
        resource_id=None,
        summary=f"[Bulk] Статус '{target_state}': успешно {succeeded} из {len(results)}",
        status="success" if failed == 0 else "error",
        details={"campaign_ids": unique_ids, "succeeded": succeeded, "failed": failed},
    )
    return BulkCampaignStateResponse(
        action=payload.action,
        total=len(results),
        succeeded=succeeded,
        failed=failed,
        results=results,
    )


async def _collect_domain_swap_plan(
    payload: BulkDomainSwapRequest,
    client: KeitaroClient,
) -> tuple[str, list[BulkDomainSwapItem]]:
    try:
        campaigns_raw, domains_raw = await asyncio.gather(
            client.list_campaigns(limit=500, offset=0),
            client.list_domains(),
        )
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    domain_map: dict[int, str] = {
        int(d["id"]): str(d.get("name") or f"Domain #{d['id']}")
        for d in extract_rows(domains_raw)
        if d.get("id") is not None
    }
    if payload.source_domain_id not in domain_map:
        raise HTTPException(status_code=422, detail=f"Исходный домен #{payload.source_domain_id} не найден")
    if payload.target_domain_id not in domain_map:
        raise HTTPException(status_code=422, detail=f"Целевой домен #{payload.target_domain_id} не найден")

    target_domain_name = domain_map[payload.target_domain_id]
    source_domain_name = domain_map[payload.source_domain_id]
    allowed_ids = set(payload.campaign_ids) if payload.campaign_ids else None

    items: list[BulkDomainSwapItem] = []
    for row in extract_rows(campaigns_raw):
        if row.get("id") is None or row.get("state") == "deleted":
            continue
        cid = int(row["id"])
        if allowed_ids is not None and cid not in allowed_ids:
            continue
        row_domain_id = int(row["domain_id"]) if row.get("domain_id") is not None else None
        if row_domain_id != payload.source_domain_id:
            continue
        items.append(
            BulkDomainSwapItem(
                campaign_id=cid,
                campaign_name=str(row.get("name") or f"Campaign #{cid}"),
                old_domain_id=row_domain_id,
                old_domain_name=str(row.get("domain") or source_domain_name),
                new_domain_id=payload.target_domain_id,
                new_domain_name=target_domain_name,
                status="pending",
            )
        )
    return target_domain_name, items


@router.post("/bulk-domain-swap/preview", response_model=BulkDomainSwapPreviewResponse)
async def preview_bulk_domain_swap(
    payload: BulkDomainSwapRequest,
    client: KeitaroClient = Depends(get_keitaro_client),
) -> BulkDomainSwapPreviewResponse:
    """Предпросмотр массовой замены домена у кампаний."""
    target_domain_name, items = await _collect_domain_swap_plan(payload, client)
    return BulkDomainSwapPreviewResponse(
        source_domain_id=payload.source_domain_id,
        target_domain_id=payload.target_domain_id,
        target_domain_name=target_domain_name,
        affected_campaigns=items,
    )


@router.post("/bulk-domain-swap/apply", response_model=BulkDomainSwapApplyResponse)
async def apply_bulk_domain_swap(
    payload: BulkDomainSwapRequest,
    db: Session = Depends(get_db),
    client: KeitaroClient = Depends(get_keitaro_client),
) -> BulkDomainSwapApplyResponse:
    """Применяет массовую замену домена через PUT /campaigns/{id}."""
    target_domain_name, items = await _collect_domain_swap_plan(payload, client)
    results: list[BulkDomainSwapItem] = []

    for item in items:
        try:
            await client.update_campaign(item.campaign_id, {"domain_id": payload.target_domain_id})
            results.append(item.model_copy(update={"status": "success"}))
        except KeitaroError as exc:
            results.append(item.model_copy(update={"status": "error", "error": exc.message}))

    succeeded = sum(1 for r in results if r.status == "success")
    failed = len(results) - succeeded
    log_operation(
        db,
        operation="bulk.domain.swap",
        resource_type="campaign",
        resource_id=None,
        summary=(
            f"[Bulk] Смена домена #{payload.source_domain_id} → #{payload.target_domain_id}: "
            f"успешно {succeeded} из {len(results)}"
        ),
        status="success" if failed == 0 else "error",
        details={
            "source_domain_id": payload.source_domain_id,
            "target_domain_id": payload.target_domain_id,
            "succeeded": succeeded,
            "failed": failed,
        },
    )
    return BulkDomainSwapApplyResponse(
        source_domain_id=payload.source_domain_id,
        target_domain_id=payload.target_domain_id,
        target_domain_name=target_domain_name,
        total=len(results),
        succeeded=succeeded,
        failed=failed,
        results=results,
    )


async def _collect_cleanup_plan(
    payload: BulkCampaignCleanupRequest,
    client: KeitaroClient,
) -> list[BulkCampaignCleanupItem]:
    try:
        campaigns_raw = await client.list_campaigns(limit=500, offset=0)
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    prefix_lower = payload.prefix.lower()
    allowed_ids = set(payload.campaign_ids) if payload.campaign_ids else None
    matched: list[BulkCampaignCleanupItem] = []
    for row in extract_rows(campaigns_raw):
        if row.get("id") is None or row.get("state") == "deleted":
            continue
        cid = int(row["id"])
        cname = str(row.get("name") or "")
        if not cname.lower().startswith(prefix_lower):
            continue
        if allowed_ids is not None and cid not in allowed_ids:
            continue
        matched.append(
            BulkCampaignCleanupItem(
                campaign_id=cid,
                campaign_name=cname,
                state=row.get("state"),
                group=row.get("group"),
                status="pending",
            )
        )
    return matched


@router.post("/bulk-cleanup/preview", response_model=BulkCampaignCleanupPreviewResponse)
async def preview_bulk_campaign_cleanup(
    payload: BulkCampaignCleanupRequest,
    client: KeitaroClient = Depends(get_keitaro_client),
) -> BulkCampaignCleanupPreviewResponse:
    """Предпросмотр тестовых кампаний, подходящих под префикс для удаления."""
    matched = await _collect_cleanup_plan(payload, client)
    return BulkCampaignCleanupPreviewResponse(prefix=payload.prefix, matched_campaigns=matched)


@router.post("/bulk-cleanup/apply", response_model=BulkCampaignCleanupApplyResponse)
async def apply_bulk_campaign_cleanup(
    payload: BulkCampaignCleanupRequest,
    db: Session = Depends(get_db),
    client: KeitaroClient = Depends(get_keitaro_client),
) -> BulkCampaignCleanupApplyResponse:
    """Удаляет тестовые кампании, соответствующие префиксу (с защитой по префиксу)."""
    matched = await _collect_cleanup_plan(payload, client)
    results: list[BulkCampaignCleanupItem] = []

    for item in matched:
        try:
            await client.delete_campaign(item.campaign_id)
            results.append(item.model_copy(update={"status": "success"}))
        except KeitaroError as exc:
            results.append(item.model_copy(update={"status": "error", "error": exc.message}))

    succeeded = sum(1 for r in results if r.status == "success")
    failed = len(results) - succeeded
    log_operation(
        db,
        operation="bulk.campaign.cleanup",
        resource_type="campaign",
        resource_id=None,
        summary=f"[Bulk] Уборка кампаний с префиксом '{payload.prefix}': удалено {succeeded} из {len(results)}",
        status="success" if failed == 0 else "error",
        details={"prefix": payload.prefix, "succeeded": succeeded, "failed": failed},
    )
    return BulkCampaignCleanupApplyResponse(
        prefix=payload.prefix,
        total=len(results),
        succeeded=succeeded,
        failed=failed,
        results=results,
    )


def _normalize_stream_offers(
    stream: dict[str, Any],
    offer_catalog: dict[int, dict[str, Any]],
) -> list[dict[str, Any]]:
    raw = stream.get("offers")
    if not isinstance(raw, list):
        return []
    result: list[dict[str, Any]] = []
    for item in raw:
        if not isinstance(item, dict) or item.get("offer_id") is None:
            continue
        oid = int(item["offer_id"])
        result.append(
            {
                "offer_id": oid,
                "name": str(offer_catalog.get(oid, {}).get("name") or item.get("name") or f"Offer #{oid}"),
                "share": int(item.get("share") or 0),
                "state": str(item.get("state") or "active"),
            }
        )
    return result


def _extract_country_codes(stream: dict[str, Any]) -> list[str]:
    raw_filters = stream.get("filters")
    if not isinstance(raw_filters, list):
        return []
    for flt in raw_filters:
        if isinstance(flt, dict) and flt.get("name") == "country":
            payload = flt.get("payload")
            if isinstance(payload, list):
                return [str(c).strip().upper() for c in payload if str(c).strip()]
    return []


@router.post("/diff", response_model=CampaignDiffResponse)
async def diff_campaigns(
    payload: CampaignDiffRequest,
    client: KeitaroClient = Depends(get_keitaro_client),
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
        raise HTTPException(status_code=404, detail=f"Эталонная кампания #{payload.reference_campaign_id} не найдена")

    offer_catalog: dict[int, dict[str, Any]] = {
        int(row["id"]): row for row in extract_rows(offers_raw) if row.get("id") is not None
    }
    ref_streams = sorted(
        extract_rows(ref_streams_raw),
        key=lambda s: (s.get("position") if s.get("position") is not None else 9999, int(s.get("id") or 0)),
    )

    targets_results: list[CampaignDiffTargetResult] = []
    for target_id in payload.target_campaign_ids:
        try:
            tgt_cmp, tgt_streams_raw = await asyncio.gather(
                client.get_campaign(target_id),
                client.list_campaign_streams(target_id),
            )
        except KeitaroError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

        tgt_name = (
            str(tgt_cmp.get("name") or f"Campaign #{target_id}") if isinstance(tgt_cmp, dict) else f"#{target_id}"
        )
        tgt_streams = sorted(
            extract_rows(tgt_streams_raw),
            key=lambda s: (s.get("position") if s.get("position") is not None else 9999, int(s.get("id") or 0)),
        )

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
                    ref_offers = _normalize_stream_offers(ref_s, offer_catalog)
                    tgt_offers = _normalize_stream_offers(tgt_s, offer_catalog)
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


@router.post("/diff/align", response_model=CampaignDiffAlignResponse)
async def align_campaigns_to_reference(
    payload: CampaignDiffRequest,
    db: Session = Depends(get_db),
    client: KeitaroClient = Depends(get_keitaro_client),
) -> CampaignDiffAlignResponse:
    """Выравнивает состав и доли офферов (landings-потоков) целевых кампаний по эталонной кампании."""
    try:
        ref_streams_raw = await client.list_campaign_streams(payload.reference_campaign_id)
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    ref_landings = [
        s
        for s in sorted(
            extract_rows(ref_streams_raw),
            key=lambda s: (s.get("position") if s.get("position") is not None else 9999, int(s.get("id") or 0)),
        )
        if s.get("schema") == "landings"
    ]
    if not ref_landings:
        raise HTTPException(
            status_code=400,
            detail="В эталонной кампании нет потоков со схемой landings для выравнивания",
        )

    results: list[CampaignDiffAlignItem] = []
    for target_id in payload.target_campaign_ids:
        try:
            tgt_cmp, tgt_streams_raw = await asyncio.gather(
                client.get_campaign(target_id),
                client.list_campaign_streams(target_id),
            )
            tgt_name = (
                str(tgt_cmp.get("name") or f"Campaign #{target_id}")
                if isinstance(tgt_cmp, dict)
                else f"Campaign #{target_id}"
            )
            tgt_landings = [
                s
                for s in sorted(
                    extract_rows(tgt_streams_raw),
                    key=lambda s: (
                        s.get("position") if s.get("position") is not None else 9999,
                        int(s.get("id") or 0),
                    ),
                )
                if s.get("schema") == "landings" and s.get("id") is not None
            ]
            updated_count = 0
            for idx, tgt_stream in enumerate(tgt_landings):
                ref_stream = ref_landings[min(idx, len(ref_landings) - 1)]
                ref_offers_raw = ref_stream.get("offers")
                if not isinstance(ref_offers_raw, list) or not ref_offers_raw:
                    continue
                clean_offers = [
                    {
                        "offer_id": int(o["offer_id"]),
                        "share": int(o.get("share") or 0),
                        "state": str(o.get("state") or "active"),
                    }
                    for o in ref_offers_raw
                    if isinstance(o, dict) and o.get("offer_id") is not None
                ]
                await client.update_stream(int(tgt_stream["id"]), {"offers": clean_offers})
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
                    campaign_name=f"Campaign #{target_id}",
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


async def _collect_stream_update_plan(
    payload: BulkStreamUpdateRequest,
    client: KeitaroClient,
) -> list[tuple[BulkStreamUpdateItem, dict[str, Any]]]:
    plan: list[tuple[BulkStreamUpdateItem, dict[str, Any]]] = []
    for cid in dict.fromkeys(payload.campaign_ids):
        try:
            cmp_raw, streams_raw = await asyncio.gather(
                client.get_campaign(cid),
                client.list_campaign_streams(cid),
            )
        except KeitaroError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

        cname = str(cmp_raw.get("name") or f"Campaign #{cid}") if isinstance(cmp_raw, dict) else f"Campaign #{cid}"
        for stream in extract_rows(streams_raw):
            if stream.get("id") is None or stream.get("state") == "deleted":
                continue
            sid = int(stream["id"])
            sname = str(stream.get("name") or f"Stream #{sid}")
            schema_name = str(stream.get("schema") or "")
            old_url = str(stream.get("action_payload") or "") if schema_name != "landings" else None
            old_countries = _extract_country_codes(stream)

            update_body: dict[str, Any] = {}
            new_url = old_url
            if payload.redirect_url and schema_name != "landings" and old_url != payload.redirect_url:
                update_body["action_payload"] = payload.redirect_url
                new_url = payload.redirect_url

            new_countries = list(old_countries)
            if payload.add_countries or payload.remove_countries:
                if old_countries or schema_name != "landings":
                    for code in payload.add_countries:
                        if code not in new_countries:
                            new_countries.append(code)
                    new_countries = [c for c in new_countries if c not in payload.remove_countries]
                    if new_countries != old_countries:
                        raw_filters = stream.get("filters")
                        current_filters: list[dict[str, Any]] = [
                            dict(f)
                            for f in (raw_filters if isinstance(raw_filters, list) else [])
                            if isinstance(f, dict)
                        ]
                        other_filters = [f for f in current_filters if f.get("name") != "country"]
                        if new_countries:
                            existing_country = next((f for f in current_filters if f.get("name") == "country"), None)
                            mode = str(existing_country.get("mode") or "accept") if existing_country else "accept"
                            other_filters.insert(0, {"name": "country", "mode": mode, "payload": new_countries})
                        update_body["filters"] = other_filters

            if update_body:
                plan.append(
                    (
                        BulkStreamUpdateItem(
                            campaign_id=cid,
                            campaign_name=cname,
                            stream_id=sid,
                            stream_name=sname,
                            schema_name=schema_name or None,
                            old_redirect_url=old_url,
                            new_redirect_url=new_url,
                            old_countries=old_countries,
                            new_countries=new_countries,
                            status="pending",
                        ),
                        update_body,
                    )
                )
    return plan


@router.post("/bulk-stream-update/preview", response_model=BulkStreamUpdatePreviewResponse)
async def preview_bulk_stream_update(
    payload: BulkStreamUpdateRequest,
    client: KeitaroClient = Depends(get_keitaro_client),
) -> BulkStreamUpdatePreviewResponse:
    """Предпросмотр массового обновления safe-page URL и/или GEO-фильтров потоков."""
    plan = await _collect_stream_update_plan(payload, client)
    return BulkStreamUpdatePreviewResponse(affected_streams=[item for item, _ in plan])


@router.post("/bulk-stream-update/apply", response_model=BulkStreamUpdateApplyResponse)
async def apply_bulk_stream_update(
    payload: BulkStreamUpdateRequest,
    db: Session = Depends(get_db),
    client: KeitaroClient = Depends(get_keitaro_client),
) -> BulkStreamUpdateApplyResponse:
    """Применяет массовое обновление URL редиректа и/или GEO-фильтров потоков."""
    plan = await _collect_stream_update_plan(payload, client)
    results: list[BulkStreamUpdateItem] = []

    for item, update_body in plan:
        try:
            await client.update_stream(item.stream_id, update_body)
            results.append(item.model_copy(update={"status": "success"}))
        except KeitaroError as exc:
            results.append(item.model_copy(update={"status": "error", "error": exc.message}))

    succeeded = sum(1 for r in results if r.status == "success")
    failed = len(results) - succeeded
    log_operation(
        db,
        operation="bulk.stream.update",
        resource_type="stream",
        resource_id=None,
        summary=f"[Bulk] Обновление фильтров/URL потоков: успешно {succeeded} из {len(results)}",
        status="success" if failed == 0 else "error",
        details={
            "campaign_ids": payload.campaign_ids,
            "redirect_url": payload.redirect_url,
            "add_countries": payload.add_countries,
            "remove_countries": payload.remove_countries,
            "succeeded": succeeded,
            "failed": failed,
        },
    )
    return BulkStreamUpdateApplyResponse(
        total=len(results),
        succeeded=succeeded,
        failed=failed,
        results=results,
    )


@router.get("/export")
async def export_campaigns_config(
    format: Literal["json", "csv"] = Query(default="json", description="Формат экспорта: json или csv"),  # noqa: A002
    campaign_ids: str | None = Query(default=None, description="ID кампаний через запятую (пусто = все)"),
    client: KeitaroClient = Depends(get_keitaro_client),
) -> Response:
    """Экспортирует конфигурации кампаний и их потоков в JSON или CSV (бэкап/перенос)."""
    try:
        campaigns_raw = await client.list_campaigns(limit=500, offset=0)
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    allowed_ids: set[int] | None = None
    if campaign_ids and campaign_ids.strip():
        allowed_ids = {int(part.strip()) for part in campaign_ids.split(",") if part.strip().isdigit()}

    campaigns = [
        row
        for row in extract_rows(campaigns_raw)
        if row.get("id") is not None
        and row.get("state") != "deleted"
        and (allowed_ids is None or int(row["id"]) in allowed_ids)
    ]

    exported: list[dict[str, Any]] = []
    for cmp_row in campaigns:
        cid = int(cmp_row["id"])
        try:
            streams_raw = await client.list_campaign_streams(cid)
            streams = extract_rows(streams_raw)
        except KeitaroError:
            streams = []
        exported.append({"campaign": cmp_row, "streams": streams})

    if format == "json":
        content = json.dumps(exported, ensure_ascii=False, indent=2)
        return Response(
            content=content,
            media_type="application/json; charset=utf-8",
            headers={"Content-Disposition": 'attachment; filename="keitaro-campaigns-export.json"'},
        )

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "campaign_id",
            "campaign_name",
            "alias",
            "state",
            "domain",
            "group",
            "stream_id",
            "stream_name",
            "schema",
            "countries",
            "redirect_url",
            "offers",
        ]
    )
    for entry in exported:
        cmp_row = entry["campaign"]
        streams = entry["streams"] or [{}]
        for st in streams:
            countries = ",".join(_extract_country_codes(st)) if st else ""
            raw_offers = st.get("offers") if isinstance(st, dict) else None
            offers_str = (
                ";".join(
                    f"{o.get('offer_id')}:{o.get('share', 0)}%"
                    for o in raw_offers
                    if isinstance(o, dict) and o.get("offer_id") is not None
                )
                if isinstance(raw_offers, list)
                else ""
            )
            writer.writerow(
                [
                    cmp_row.get("id", ""),
                    cmp_row.get("name", ""),
                    cmp_row.get("alias", ""),
                    cmp_row.get("state", ""),
                    cmp_row.get("domain", ""),
                    cmp_row.get("group", ""),
                    st.get("id", "") if isinstance(st, dict) else "",
                    st.get("name", "") if isinstance(st, dict) else "",
                    st.get("schema", "") if isinstance(st, dict) else "",
                    countries,
                    st.get("action_payload", "") if isinstance(st, dict) else "",
                    offers_str,
                ]
            )
    return Response(
        content=buf.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="keitaro-campaigns-export.csv"'},
    )

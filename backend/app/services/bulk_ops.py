"""Сервисы массовых операций: Bulk Create, Clone to GEOs, Bulk Replace, State, Domain Swap, Cleanup, Export."""

import asyncio
from copy import deepcopy
import csv
import io
import json
import secrets
from typing import Any, Literal

from fastapi import HTTPException, Response
from sqlalchemy.orm import Session

from app.config import Settings
from app.database import log_operation
from app.keitaro import KeitaroClientProtocol, KeitaroError
from app.keitaro_helpers import build_keitaro_campaign_url, build_tracking_url, extract_rows
from app.schemas import (
    BulkCampaignCleanupApplyResponse,
    BulkCampaignCleanupItem,
    BulkCampaignCleanupRequest,
    BulkCampaignCreateRequest,
    BulkCampaignCreateResponse,
    BulkCampaignResultItem,
    BulkCampaignStateItem,
    BulkCampaignStateRequest,
    BulkCampaignStateResponse,
    BulkDomainSwapApplyResponse,
    BulkDomainSwapItem,
    BulkDomainSwapRequest,
    BulkOfferReplaceApplyResponse,
    BulkOfferReplaceApplyResult,
    BulkOfferReplaceRequest,
    BulkReplaceStreamPreview,
    BulkReplaceStreamSkipped,
    BulkStreamUpdateApplyResponse,
    BulkStreamUpdateItem,
    BulkStreamUpdateRequest,
    CloneGeoResultItem,
    CloneGeosRequest,
    CloneGeosResponse,
)
from app.services.keitaro_ops import (
    apply_campaign_name_prefix,
    build_updated_country_filters,
    extract_country_codes,
    fetch_all_campaigns,
    gather_bounded,
    rollback_created_campaign,
    safe_int,
    sanitize_csv_cell,
)
from app.services.offers import (
    compute_offer_diff,
    compute_stream_replacement,
    delete_campaign_snapshots,
    upsert_stream_snapshots,
)


async def bulk_create_campaigns_service(
    payload: BulkCampaignCreateRequest,
    db: Session,
    client: KeitaroClientProtocol,
    settings: Settings,
) -> BulkCampaignCreateResponse:
    """Массово создаёт кампании из списка (Название, GEO, Offer ID) с независимой обработкой строк."""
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
    offer_ids = {oid for r in extract_rows(offers_raw) if (oid := safe_int(r.get("id"))) is not None}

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
                await rollback_created_campaign(client, campaign_id)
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


async def clone_campaign_to_geos_service(
    campaign_id: int,
    payload: CloneGeosRequest,
    db: Session,
    client: KeitaroClientProtocol,
    settings: Settings,
) -> CloneGeosResponse:
    """Клонирует настройки и потоки кампании на пачку GEO с заменой фильтра страны в Flow 1."""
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
        key=lambda s: (
            pos if (pos := safe_int(s.get("position"))) is not None else 9999,
            safe_int(s.get("id"), 0) or 0,
        ),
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
                val = safe_int(source_campaign.get(key))
                if val is not None:
                    cmp_payload[key] = val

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
                            "offer_id": oid,
                            "share": safe_int(o.get("share"), 0) or 0,
                            "state": str(o.get("state") or "active"),
                        }
                        for o in stream["offers"]
                        if isinstance(o, dict) and (oid := safe_int(o.get("offer_id"))) is not None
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
                await rollback_created_campaign(client, new_cid)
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


async def collect_replace_plan(
    payload: BulkOfferReplaceRequest,
    client: KeitaroClientProtocol,
) -> tuple[
    list[BulkReplaceStreamPreview],
    list[BulkReplaceStreamSkipped],
    dict[int, dict[str, Any]],
]:
    """Собирает план массовой замены или отключения оффера по всем кампаниям."""
    try:
        all_campaigns, offers_raw = await asyncio.gather(
            fetch_all_campaigns(client),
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
    campaigns = [r for r in all_campaigns if target_cids is None or int(r["id"]) in target_cids]

    async def _fetch_streams(cid: int) -> tuple[int, list[dict[str, Any]]]:
        try:
            rows = await client.list_campaign_streams(cid)
            return cid, extract_rows(rows)
        except KeitaroError:
            return cid, []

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


async def apply_bulk_offer_replace_service(
    payload: BulkOfferReplaceRequest,
    db: Session,
    client: KeitaroClientProtocol,
) -> BulkOfferReplaceApplyResponse:
    """Применяет массовую замену/отключение оффера в Keitaro с записью diff в журнал операций."""
    affected, skipped, _ = await collect_replace_plan(payload, client)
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


async def bulk_update_campaign_state_service(
    payload: BulkCampaignStateRequest,
    db: Session,
    client: KeitaroClientProtocol,
) -> BulkCampaignStateResponse:
    """Массово включает или ставит на паузу выбранные кампании."""
    try:
        all_campaigns = await fetch_all_campaigns(client)
        name_by_id = {int(r["id"]): str(r.get("name") or f"Campaign #{r['id']}") for r in all_campaigns}
    except KeitaroError:
        name_by_id = {}

    unique_ids = list(dict.fromkeys(payload.campaign_ids))
    target_state = "active" if payload.action == "enable" else "disabled"

    async def _toggle_one(cid: int) -> BulkCampaignStateItem:
        cname = name_by_id.get(cid)
        try:
            if payload.action == "enable":
                res = await client.enable_campaign(cid)
            else:
                res = await client.disable_campaign(cid)
            resolved_state = str(res.get("state") or target_state) if isinstance(res, dict) else target_state
            return BulkCampaignStateItem(
                campaign_id=cid,
                campaign_name=cname,
                status="success",
                state=resolved_state,
            )
        except KeitaroError as exc:
            return BulkCampaignStateItem(
                campaign_id=cid,
                campaign_name=cname,
                status="error",
                error=exc.message,
            )

    results = await gather_bounded([_toggle_one(cid) for cid in unique_ids], limit=5)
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


async def collect_domain_swap_plan(
    payload: BulkDomainSwapRequest,
    client: KeitaroClientProtocol,
) -> tuple[str, list[BulkDomainSwapItem]]:
    """Формирует список кампаний для массовой смены домена."""
    try:
        all_campaigns, domains_raw = await asyncio.gather(
            fetch_all_campaigns(client),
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
    for row in all_campaigns:
        cid = int(row["id"])
        if allowed_ids is not None and cid not in allowed_ids:
            continue
        row_domain_id = safe_int(row.get("domain_id"))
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


async def apply_bulk_domain_swap_service(
    payload: BulkDomainSwapRequest,
    db: Session,
    client: KeitaroClientProtocol,
) -> BulkDomainSwapApplyResponse:
    """Применяет массовую замену домена через PUT /campaigns/{id}."""
    target_domain_name, items = await collect_domain_swap_plan(payload, client)

    async def _swap_one(item: BulkDomainSwapItem) -> BulkDomainSwapItem:
        try:
            await client.update_campaign(item.campaign_id, {"domain_id": payload.target_domain_id})
            return item.model_copy(update={"status": "success"})
        except KeitaroError as exc:
            return item.model_copy(update={"status": "error", "error": exc.message})

    results = await gather_bounded([_swap_one(item) for item in items], limit=5)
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


async def collect_cleanup_plan(
    payload: BulkCampaignCleanupRequest,
    client: KeitaroClientProtocol,
) -> list[BulkCampaignCleanupItem]:
    """Подбирает не-удалённые кампании, подходящие под заданный префикс имени."""
    try:
        all_campaigns = await fetch_all_campaigns(client)
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    prefix_lower = payload.prefix.lower()
    allowed_ids = set(payload.campaign_ids) if payload.campaign_ids else None
    matched: list[BulkCampaignCleanupItem] = []
    for row in all_campaigns:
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


async def apply_bulk_campaign_cleanup_service(
    payload: BulkCampaignCleanupRequest,
    db: Session,
    client: KeitaroClientProtocol,
) -> BulkCampaignCleanupApplyResponse:
    """Удаляет тестовые кампании, соответствующие префиксу (с защитой по префиксу)."""
    matched = await collect_cleanup_plan(payload, client)

    async def _delete_one(item: BulkCampaignCleanupItem) -> BulkCampaignCleanupItem:
        try:
            await client.delete_campaign(item.campaign_id)
            return item.model_copy(update={"status": "success"})
        except KeitaroError as exc:
            return item.model_copy(update={"status": "error", "error": exc.message})

    results = await gather_bounded([_delete_one(item) for item in matched], limit=5)
    for res in results:
        if res.status == "success":
            delete_campaign_snapshots(db, res.campaign_id)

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


async def collect_stream_update_plan(
    payload: BulkStreamUpdateRequest,
    client: KeitaroClientProtocol,
) -> list[tuple[BulkStreamUpdateItem, dict[str, Any]]]:
    """Собирает план массового обновления URL редиректа и/или GEO-фильтров потоков."""
    unique_cids = list(dict.fromkeys(payload.campaign_ids))

    async def _fetch_campaign_with_streams(cid: int) -> tuple[int, Any, Any]:
        cmp_raw, streams_raw = await asyncio.gather(
            client.get_campaign(cid),
            client.list_campaign_streams(cid),
        )
        return cid, cmp_raw, streams_raw

    try:
        fetched = await gather_bounded([_fetch_campaign_with_streams(cid) for cid in unique_cids], limit=8)
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    plan: list[tuple[BulkStreamUpdateItem, dict[str, Any]]] = []
    for cid, cmp_raw, streams_raw in fetched:
        cname = str(cmp_raw.get("name") or f"Campaign #{cid}") if isinstance(cmp_raw, dict) else f"Campaign #{cid}"
        for stream in extract_rows(streams_raw):
            sid = safe_int(stream.get("id"))
            if sid is None or stream.get("state") == "deleted":
                continue
            sname = str(stream.get("name") or f"Stream #{sid}")
            schema_name = str(stream.get("schema") or "")
            old_url = str(stream.get("action_payload") or "") if schema_name != "landings" else None
            old_countries = extract_country_codes(stream)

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
                        update_body["filters"] = build_updated_country_filters(stream, new_countries)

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


async def apply_bulk_stream_update_service(
    payload: BulkStreamUpdateRequest,
    db: Session,
    client: KeitaroClientProtocol,
) -> BulkStreamUpdateApplyResponse:
    """Применяет массовое обновление URL редиректа и/или GEO-фильтров потоков."""
    plan = await collect_stream_update_plan(payload, client)

    async def _update_one(item: BulkStreamUpdateItem, update_body: dict[str, Any]) -> BulkStreamUpdateItem:
        try:
            await client.update_stream(item.stream_id, update_body)
            return item.model_copy(update={"status": "success"})
        except KeitaroError as exc:
            return item.model_copy(update={"status": "error", "error": exc.message})

    results = await gather_bounded([_update_one(item, body) for item, body in plan], limit=5)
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


def _parse_campaign_ids_param(campaign_ids: str | None) -> set[int] | None:
    """Разбирает строку campaign_ids через запятую и отклоняет нечисловые значения."""
    if not campaign_ids or not campaign_ids.strip():
        return None
    parsed: set[int] = set()
    invalid: list[str] = []
    for raw_part in campaign_ids.split(","):
        part = raw_part.strip()
        if not part:
            continue
        if not part.isdigit() or int(part) <= 0:
            invalid.append(part)
        else:
            parsed.add(int(part))
    if invalid:
        raise HTTPException(
            status_code=422,
            detail=f"Некорректные ID кампаний в campaign_ids: {', '.join(invalid)}",
        )
    return parsed or None


async def export_campaigns_service(
    fmt: Literal["json", "csv"],
    campaign_ids: str | None,
    client: KeitaroClientProtocol,
) -> Response:
    """Экспортирует конфигурации кампаний и их потоков в JSON или CSV (бэкап/перенос)."""
    allowed_ids = _parse_campaign_ids_param(campaign_ids)

    try:
        all_campaigns = await fetch_all_campaigns(client)
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    campaigns = [row for row in all_campaigns if allowed_ids is None or int(row["id"]) in allowed_ids]

    async def _fetch_streams_for_export(cmp_row: dict[str, Any]) -> dict[str, Any]:
        cid = int(cmp_row["id"])
        try:
            streams_raw = await client.list_campaign_streams(cid)
            streams = extract_rows(streams_raw)
        except KeitaroError:
            streams = []
        return {"campaign": cmp_row, "streams": streams}

    exported = await gather_bounded([_fetch_streams_for_export(c) for c in campaigns], limit=8)

    if fmt == "json":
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
            countries = ",".join(extract_country_codes(st)) if isinstance(st, dict) and st else ""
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
                    sanitize_csv_cell(cmp_row.get("id", "")),
                    sanitize_csv_cell(cmp_row.get("name", "")),
                    sanitize_csv_cell(cmp_row.get("alias", "")),
                    sanitize_csv_cell(cmp_row.get("state", "")),
                    sanitize_csv_cell(cmp_row.get("domain", "")),
                    sanitize_csv_cell(cmp_row.get("group", "")),
                    sanitize_csv_cell(st.get("id", "") if isinstance(st, dict) else ""),
                    sanitize_csv_cell(st.get("name", "") if isinstance(st, dict) else ""),
                    sanitize_csv_cell(st.get("schema", "") if isinstance(st, dict) else ""),
                    sanitize_csv_cell(countries),
                    sanitize_csv_cell(st.get("action_payload", "") if isinstance(st, dict) else ""),
                    sanitize_csv_cell(offers_str),
                ]
            )
    return Response(
        content=buf.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="keitaro-campaigns-export.csv"'},
    )

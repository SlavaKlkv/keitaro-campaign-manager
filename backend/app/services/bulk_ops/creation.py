"""Массовые операции: creation."""

import asyncio
from copy import deepcopy
import secrets
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings
from app.database import log_operation
from app.exceptions import NotFoundError, ValidationAppError
from app.keitaro import KeitaroClientProtocol, KeitaroError
from app.keitaro_helpers import build_keitaro_campaign_url, build_tracking_url, extract_rows
from app.schemas import (
    BulkCampaignCreateRequest,
    BulkCampaignCreateResponse,
    BulkCampaignResultItem,
    CloneGeoResultItem,
    CloneGeosRequest,
    CloneGeosResponse,
)
from app.services.keitaro_ops import (
    apply_campaign_name_prefix,
    create_standard_campaign_with_streams,
    find_catalog_row,
    rollback_created_campaign,
    safe_int,
)


async def bulk_create_campaigns_service(
    payload: BulkCampaignCreateRequest, db: AsyncSession, client: KeitaroClientProtocol, settings: Settings
) -> BulkCampaignCreateResponse:
    """Массово создаёт кампании из списка (Название, GEO, Offer ID) с независимой обработкой строк."""
    domains_raw, groups_raw, sources_raw, offers_raw = await asyncio.gather(
        client.list_domains(), client.list_groups("campaigns"), client.list_traffic_sources(), client.list_offers()
    )
    domain_rows = extract_rows(domains_raw)
    group_rows = extract_rows(groups_raw)
    source_rows = extract_rows(sources_raw)
    offer_ids = {oid for r in extract_rows(offers_raw) if (oid := safe_int(r.get("id"))) is not None}
    domain_row = find_catalog_row(domain_rows, payload.domain_id)
    if domain_row is None:
        raise ValidationAppError("Выбранный домен не найден в Keitaro")
    if find_catalog_row(group_rows, payload.group_id) is None:
        raise ValidationAppError("Выбранная группа кампаний не найдена в Keitaro")
    if find_catalog_row(source_rows, payload.traffic_source_id) is None:
        raise ValidationAppError("Выбранный источник трафика не найден в Keitaro")
    base_url = getattr(client, "base_url", None) or settings.keitaro_base_url
    results: list[BulkCampaignResultItem] = []
    for idx, item in enumerate(payload.items):
        effective_name = apply_campaign_name_prefix(item.name, settings.campaign_name_prefix)
        if item.offer_id not in offer_ids:
            err = f"Оффер #{item.offer_id} не найден в Keitaro"
            await log_operation(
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
            created, campaign_id = await create_standard_campaign_with_streams(
                client,
                name=effective_name,
                alias=alias,
                country_code=item.country_code,
                offer_id=item.offer_id,
                domain_id=payload.domain_id,
                group_id=payload.group_id,
                traffic_source_id=payload.traffic_source_id,
                safe_redirect_url=settings.safe_redirect_url,
            )
            resolved_alias = str(created.get("alias") or alias)
            resolved_name = str(created.get("name") or effective_name)
            await log_operation(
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
            detail = exc.message if isinstance(exc, KeitaroError) else "Ошибка ответа Keitaro"
            await log_operation(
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
        total=len(results), succeeded=succeeded, failed=len(results) - succeeded, results=results
    )


async def clone_campaign_to_geos_service(
    campaign_id: int, payload: CloneGeosRequest, db: AsyncSession, client: KeitaroClientProtocol, settings: Settings
) -> CloneGeosResponse:
    """Клонирует настройки и потоки кампании на пачку GEO с заменой фильтра страны в Flow 1."""
    source_campaign, source_streams_raw, domains_raw = await asyncio.gather(
        client.get_campaign(campaign_id), client.list_campaign_streams(campaign_id), client.list_domains()
    )
    if not isinstance(source_campaign, dict) or source_campaign.get("id") is None:
        raise NotFoundError("Исходная кампания не найдена")
    source_streams = sorted(
        extract_rows(source_streams_raw),
        key=lambda s: (
            pos if (pos := safe_int(s.get("position"))) is not None else 9999,
            safe_int(s.get("id"), 0) or 0,
        ),
    )
    domain_rows = extract_rows(domains_raw)
    domain_row = next((r for r in domain_rows if str(r.get("id")) == str(source_campaign.get("domain_id"))), None)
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
                is_geo_flow = not geo_patched and (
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
            await log_operation(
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
                        domain_row.get("name") if domain_row else source_campaign.get("domain"), resolved_alias
                    ),
                    keitaro_url=build_keitaro_campaign_url(base_url, new_cid),
                )
            )
        except (KeitaroError, KeyError, TypeError, ValueError) as exc:
            if new_cid is not None:
                await rollback_created_campaign(client, new_cid)
            detail = exc.message if isinstance(exc, KeitaroError) else "Ошибка клонирования кампании"
            await log_operation(
                db,
                operation="bulk.campaign.clone",
                resource_type="campaign",
                resource_id=new_cid,
                summary=f"Ошибка клонирования кампании #{campaign_id} на {geo}: {detail}",
                status="error",
                details={"source_campaign_id": campaign_id, "country_code": geo},
            )
            results.append(CloneGeoResultItem(country_code=geo, status="error", name=target_name, error=detail))
    succeeded = sum(1 for r in results if r.status == "success")
    return CloneGeosResponse(
        source_campaign_id=campaign_id,
        total=len(results),
        succeeded=succeeded,
        failed=len(results) - succeeded,
        results=results,
    )

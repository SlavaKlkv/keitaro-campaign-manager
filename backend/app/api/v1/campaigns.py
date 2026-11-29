"""Роутер операций с кампаниями и потоками Keitaro."""

import asyncio
import logging
import secrets
from typing import Any

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.database import get_db, log_operation
from app.exceptions import NotFoundError, UpstreamError, ValidationAppError
from app.guarded_client import get_guarded_client, snapshot_versions
from app.keitaro import KeitaroClientProtocol, KeitaroError
from app.keitaro_helpers import build_keitaro_campaign_url, build_tracking_url, extract_rows
from app.schemas import (
    CampaignCreateRequest,
    CampaignCreateResponse,
    CampaignStateUpdateResponse,
    CampaignSummary,
    CampaignUpdateRequest,
)
from app.services.keitaro_ops import (
    apply_campaign_name_prefix,
    create_standard_campaign_with_streams,
    find_catalog_row,
    to_campaign_summary,
)
from app.services.offers import delete_campaign_snapshots

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/campaigns", tags=["campaigns"])


@router.get("", response_model=list[CampaignSummary])
async def list_campaigns(
    limit: int = Query(default=200, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    client: KeitaroClientProtocol = Depends(get_guarded_client),
) -> list[CampaignSummary]:
    """Возвращает список активных/архивных кампаний из Keitaro."""
    payload = await client.list_campaigns(limit=limit, offset=offset)
    base_url = getattr(client, "base_url", None) or get_settings().keitaro_base_url
    return [
        to_campaign_summary(row, base_url)
        for row in extract_rows(payload)
        if row.get("id") is not None and row.get("state") != "deleted"
    ]


@router.post("", response_model=CampaignCreateResponse, status_code=status.HTTP_201_CREATED)
async def create_campaign(
    payload: CampaignCreateRequest,
    db: AsyncSession = Depends(get_db),
    client: KeitaroClientProtocol = Depends(get_guarded_client),
) -> CampaignCreateResponse:
    """Создаёт кампанию (ротация по позиции, CPC) и 2 потока: Geo→SafeURL и Offer 100%."""
    settings = get_settings()
    domains_raw, groups_raw, sources_raw, offers_raw = await asyncio.gather(
        client.list_domains(), client.list_groups("campaigns"), client.list_traffic_sources(), client.list_offers()
    )
    domain_rows = extract_rows(domains_raw)
    group_rows = extract_rows(groups_raw)
    source_rows = extract_rows(sources_raw)
    offer_rows = extract_rows(offers_raw)
    domain_row = find_catalog_row(domain_rows, payload.domain_id)
    if domain_row is None:
        raise ValidationAppError("Выбранный домен не найден в Keitaro")
    if find_catalog_row(group_rows, payload.group_id) is None:
        raise ValidationAppError("Выбранная группа кампаний не найдена в Keitaro")
    if find_catalog_row(source_rows, payload.traffic_source_id) is None:
        raise ValidationAppError("Выбранный источник трафика не найден в Keitaro")
    if find_catalog_row(offer_rows, payload.offer_id) is None:
        raise ValidationAppError("Выбранный оффер не найден в Keitaro")
    effective_name = apply_campaign_name_prefix(payload.name, settings.campaign_name_prefix)
    alias = payload.alias or f"cmp-{secrets.token_hex(4)}"
    try:
        created, campaign_id = await create_standard_campaign_with_streams(
            client,
            name=effective_name,
            alias=alias,
            country_code=payload.country_code,
            offer_id=payload.offer_id,
            domain_id=payload.domain_id,
            group_id=payload.group_id,
            traffic_source_id=payload.traffic_source_id,
            safe_redirect_url=settings.safe_redirect_url,
        )
    except (KeitaroError, KeyError, TypeError, ValueError) as exc:
        detail = (
            exc.message if isinstance(exc, KeitaroError) else "Неожиданный формат ответа Keitaro при создании кампании"
        )
        await log_operation(
            db,
            operation="campaign.create",
            resource_type="campaign",
            resource_id=None,
            summary=f"Ошибка создания кампании '{effective_name}': {detail}",
            status="error",
            details={"country_code": payload.country_code, "offer_id": payload.offer_id},
        )
        if isinstance(exc, KeitaroError):
            raise
        raise UpstreamError(detail) from exc
    resolved_alias = str(created.get("alias") or alias)
    resolved_name = str(created.get("name") or effective_name)
    await log_operation(
        db,
        operation="campaign.create",
        resource_type="campaign",
        resource_id=campaign_id,
        summary=f"Создана кампания '{resolved_name}' (Geo {payload.country_code}, оффер #{payload.offer_id})",
        status="success",
        details={
            "alias": resolved_alias,
            "country_code": payload.country_code,
            "offer_id": payload.offer_id,
            "domain_id": payload.domain_id,
            "group_id": payload.group_id,
            "traffic_source_id": payload.traffic_source_id,
        },
    )
    base_url = getattr(client, "base_url", None) or settings.keitaro_base_url
    return CampaignCreateResponse(
        id=campaign_id,
        name=resolved_name,
        alias=resolved_alias,
        country_code=payload.country_code,
        offer_id=payload.offer_id,
        domain_id=payload.domain_id,
        group_id=payload.group_id,
        traffic_source_id=payload.traffic_source_id,
        streams_created=2,
        tracking_url=build_tracking_url(domain_row.get("name"), resolved_alias),
        keitaro_url=build_keitaro_campaign_url(base_url, campaign_id),
    )


@router.get("/{id}", response_model=CampaignSummary)
async def get_campaign_detail(id: int, client: KeitaroClientProtocol = Depends(get_guarded_client)) -> CampaignSummary:
    """Возвращает карточку одной кампании по ID."""
    campaign_id = id
    campaign_raw = await client.get_campaign(campaign_id)
    if not isinstance(campaign_raw, dict) or campaign_raw.get("id") is None:
        raise NotFoundError(f"Кампания #{campaign_id} не найдена")
    base_url = getattr(client, "base_url", None) or get_settings().keitaro_base_url
    return to_campaign_summary(campaign_raw, base_url).model_copy(
        update={"revision": (await snapshot_versions(client, [campaign_id]))[campaign_id]}
    )


@router.delete("/{id}", status_code=status.HTTP_200_OK)
async def delete_campaign(
    id: int, db: AsyncSession = Depends(get_db), client: KeitaroClientProtocol = Depends(get_guarded_client)
) -> dict[str, Any]:
    """Удаляет кампанию в Keitaro, очищает её снимки и фиксирует событие в журнале."""
    campaign_id = id
    await client.delete_campaign(campaign_id)
    await delete_campaign_snapshots(db, campaign_id)
    await log_operation(
        db,
        operation="campaign.delete",
        resource_type="campaign",
        resource_id=campaign_id,
        summary=f"Удалена кампания #{campaign_id}",
        status="success",
    )
    return {"deleted": True, "campaign_id": campaign_id}


async def _set_campaign_state(
    campaign_id: int, action: str, db: AsyncSession, client: KeitaroClientProtocol
) -> CampaignStateUpdateResponse:
    target_state = "active" if action == "enable" else "disabled"
    if action == "enable":
        updated = await client.enable_campaign(campaign_id)
    else:
        updated = await client.disable_campaign(campaign_id)
    resolved_state = str(updated.get("state") or target_state) if isinstance(updated, dict) else target_state
    await log_operation(
        db,
        operation=f"campaign.{action}",
        resource_type="campaign",
        resource_id=campaign_id,
        summary=f"Кампания #{campaign_id} переведена в статус '{resolved_state}'",
        status="success",
        details={"campaign_id": campaign_id, "state": resolved_state},
    )
    return CampaignStateUpdateResponse(
        revision=(await snapshot_versions(client, [campaign_id]))[campaign_id],
        campaign_id=campaign_id,
        state=resolved_state,
        updated=True,
    )


@router.post("/{id}/enable", response_model=CampaignStateUpdateResponse)
async def enable_campaign(
    id: int, db: AsyncSession = Depends(get_db), client: KeitaroClientProtocol = Depends(get_guarded_client)
) -> CampaignStateUpdateResponse:
    """Включает кампанию в Keitaro."""
    return await _set_campaign_state(id, "enable", db, client)


@router.post("/{id}/disable", response_model=CampaignStateUpdateResponse)
async def disable_campaign(
    id: int, db: AsyncSession = Depends(get_db), client: KeitaroClientProtocol = Depends(get_guarded_client)
) -> CampaignStateUpdateResponse:
    """Ставит кампанию на паузу в Keitaro."""
    return await _set_campaign_state(id, "disable", db, client)


@router.put("/{id}", response_model=CampaignSummary)
async def update_campaign(
    id: int,
    payload: CampaignUpdateRequest,
    db: AsyncSession = Depends(get_db),
    client: KeitaroClientProtocol = Depends(get_guarded_client),
) -> CampaignSummary:
    """Обновляет параметры кампании (имя, домен, группу, источник трафика)."""
    campaign_id = id
    update_data = payload.model_dump(exclude_none=True)
    updated = await client.update_campaign(campaign_id, update_data)
    if not isinstance(updated, dict) or updated.get("id") is None:
        updated = await client.get_campaign(campaign_id)
    if not isinstance(updated, dict) or updated.get("id") is None:
        raise NotFoundError("Кампания не найдена в Keitaro")
    await log_operation(
        db,
        operation="campaign.update",
        resource_type="campaign",
        resource_id=campaign_id,
        summary=f"Обновлены параметры кампании #{campaign_id}",
        status="success",
        details=update_data,
    )
    base_url = getattr(client, "base_url", None) or get_settings().keitaro_base_url
    return to_campaign_summary(updated, base_url).model_copy(
        update={"revision": (await snapshot_versions(client, [campaign_id]))[campaign_id]}
    )

"""Тонкий роутер массовых операций и сравнения кампаний."""

from typing import Literal

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.database import get_db
from app.guarded_client import get_guarded_client, snapshot_versions
from app.keitaro import KeitaroClientProtocol
from app.schemas import (
    BulkCampaignCleanupApplyResponse,
    BulkCampaignCleanupPreviewResponse,
    BulkCampaignCleanupRequest,
    BulkCampaignCreateRequest,
    BulkCampaignCreateResponse,
    BulkCampaignStateRequest,
    BulkCampaignStateResponse,
    BulkDomainSwapApplyResponse,
    BulkDomainSwapPreviewResponse,
    BulkDomainSwapRequest,
    BulkOfferReplaceApplyResponse,
    BulkOfferReplacePreviewResponse,
    BulkOfferReplaceRequest,
    BulkStreamUpdateApplyResponse,
    BulkStreamUpdatePreviewResponse,
    BulkStreamUpdateRequest,
    CampaignDiffAlignResponse,
    CampaignDiffRequest,
    CampaignDiffResponse,
    CloneGeosRequest,
    CloneGeosResponse,
)
from app.services.bulk_ops import (
    apply_bulk_campaign_cleanup_service,
    apply_bulk_domain_swap_service,
    apply_bulk_offer_replace_service,
    apply_bulk_stream_update_service,
    bulk_create_campaigns_service,
    bulk_update_campaign_state_service,
    clone_campaign_to_geos_service,
    collect_cleanup_plan,
    collect_domain_swap_plan,
    collect_replace_plan,
    collect_stream_update_plan,
    export_campaigns_service,
)
from app.services.diff import align_campaigns_service, diff_campaigns_service

router = APIRouter(prefix="/campaigns", tags=["bulk"])


@router.post("/bulk", response_model=BulkCampaignCreateResponse)
async def bulk_create_campaigns(
    payload: BulkCampaignCreateRequest,
    db: AsyncSession = Depends(get_db),
    client: KeitaroClientProtocol = Depends(get_guarded_client),
) -> BulkCampaignCreateResponse:
    """Массово создаёт кампании из списка (Название, GEO, Offer ID) с независимой обработкой строк."""
    return await bulk_create_campaigns_service(payload, db, client, get_settings())


@router.post("/{id}/clone-geos", response_model=CloneGeosResponse)
async def clone_campaign_to_geos(
    id: int,  # noqa: A002
    payload: CloneGeosRequest,
    db: AsyncSession = Depends(get_db),
    client: KeitaroClientProtocol = Depends(get_guarded_client),
) -> CloneGeosResponse:
    """Клонирует настройки и потоки кампании на пачку GEO с заменой фильтра страны в Flow 1."""
    return await clone_campaign_to_geos_service(id, payload, db, client, get_settings())


@router.post("/bulk-offer-replace/preview", response_model=BulkOfferReplacePreviewResponse)
async def preview_bulk_offer_replace(
    payload: BulkOfferReplaceRequest,
    client: KeitaroClientProtocol = Depends(get_guarded_client),
) -> BulkOfferReplacePreviewResponse:
    """Предпросмотр массовой замены или отключения оффера во всех затронутых потоках."""
    affected, skipped, _ = await collect_replace_plan(payload, client)
    return BulkOfferReplacePreviewResponse(
        versions=await snapshot_versions(client, [item.campaign_id for item in affected]),
        source_offer_id=payload.source_offer_id,
        target_offer_id=payload.target_offer_id,
        affected_streams=affected,
        skipped_streams=skipped,
    )


@router.post("/bulk-offer-replace/apply", response_model=BulkOfferReplaceApplyResponse)
async def apply_bulk_offer_replace(
    payload: BulkOfferReplaceRequest,
    db: AsyncSession = Depends(get_db),
    client: KeitaroClientProtocol = Depends(get_guarded_client),
) -> BulkOfferReplaceApplyResponse:
    """Применяет массовую замену/отключение оффера в Keitaro с записью diff в журнал операций."""
    return await apply_bulk_offer_replace_service(payload, db, client)


@router.post("/bulk-state", response_model=BulkCampaignStateResponse)
async def bulk_update_campaign_state(
    payload: BulkCampaignStateRequest,
    db: AsyncSession = Depends(get_db),
    client: KeitaroClientProtocol = Depends(get_guarded_client),
) -> BulkCampaignStateResponse:
    """Массово включает или ставит на паузу выбранные кампании."""
    return await bulk_update_campaign_state_service(payload, db, client)


@router.post("/bulk-domain-swap/preview", response_model=BulkDomainSwapPreviewResponse)
async def preview_bulk_domain_swap(
    payload: BulkDomainSwapRequest,
    client: KeitaroClientProtocol = Depends(get_guarded_client),
) -> BulkDomainSwapPreviewResponse:
    """Предпросмотр массовой замены домена у кампаний."""
    target_domain_name, items = await collect_domain_swap_plan(payload, client)
    return BulkDomainSwapPreviewResponse(
        versions=await snapshot_versions(client, [item.campaign_id for item in items]),
        source_domain_id=payload.source_domain_id,
        target_domain_id=payload.target_domain_id,
        target_domain_name=target_domain_name,
        affected_campaigns=items,
    )


@router.post("/bulk-domain-swap/apply", response_model=BulkDomainSwapApplyResponse)
async def apply_bulk_domain_swap(
    payload: BulkDomainSwapRequest,
    db: AsyncSession = Depends(get_db),
    client: KeitaroClientProtocol = Depends(get_guarded_client),
) -> BulkDomainSwapApplyResponse:
    """Применяет массовую замену домена через PUT /campaigns/{id}."""
    return await apply_bulk_domain_swap_service(payload, db, client)


@router.post("/bulk-cleanup/preview", response_model=BulkCampaignCleanupPreviewResponse)
async def preview_bulk_campaign_cleanup(
    payload: BulkCampaignCleanupRequest,
    client: KeitaroClientProtocol = Depends(get_guarded_client),
) -> BulkCampaignCleanupPreviewResponse:
    """Предпросмотр тестовых кампаний, подходящих под префикс для удаления."""
    matched = await collect_cleanup_plan(payload, client)
    return BulkCampaignCleanupPreviewResponse(
        versions=await snapshot_versions(client, [item.campaign_id for item in matched]),
        prefix=payload.prefix,
        matched_campaigns=matched,
    )


@router.post("/bulk-cleanup/apply", response_model=BulkCampaignCleanupApplyResponse)
async def apply_bulk_campaign_cleanup(
    payload: BulkCampaignCleanupRequest,
    db: AsyncSession = Depends(get_db),
    client: KeitaroClientProtocol = Depends(get_guarded_client),
) -> BulkCampaignCleanupApplyResponse:
    """Удаляет тестовые кампании, соответствующие префиксу (с защитой по префиксу)."""
    return await apply_bulk_campaign_cleanup_service(payload, db, client)


@router.post("/diff", response_model=CampaignDiffResponse)
async def diff_campaigns(
    payload: CampaignDiffRequest,
    client: KeitaroClientProtocol = Depends(get_guarded_client),
) -> CampaignDiffResponse:
    """Сравнивает эталонную кампанию с целевыми и выявляет расхождения по потокам, офферам и фильтрам."""
    result = await diff_campaigns_service(payload, client)
    result.versions = await snapshot_versions(client, [payload.reference_campaign_id, *payload.target_campaign_ids])
    return result


@router.post("/diff/align", response_model=CampaignDiffAlignResponse)
async def align_campaigns_to_reference(
    payload: CampaignDiffRequest,
    db: AsyncSession = Depends(get_db),
    client: KeitaroClientProtocol = Depends(get_guarded_client),
) -> CampaignDiffAlignResponse:
    """Выравнивает состав и доли офферов (landings-потоков) целевых кампаний по эталонной кампании."""
    return await align_campaigns_service(payload, db, client)


@router.post("/bulk-stream-update/preview", response_model=BulkStreamUpdatePreviewResponse)
async def preview_bulk_stream_update(
    payload: BulkStreamUpdateRequest,
    client: KeitaroClientProtocol = Depends(get_guarded_client),
) -> BulkStreamUpdatePreviewResponse:
    """Предпросмотр массового обновления safe-page URL и/или GEO-фильтров потоков."""
    plan = await collect_stream_update_plan(payload, client)
    return BulkStreamUpdatePreviewResponse(
        versions=await snapshot_versions(client, [item.campaign_id for item, _ in plan]),
        affected_streams=[item for item, _ in plan],
    )


@router.post("/bulk-stream-update/apply", response_model=BulkStreamUpdateApplyResponse)
async def apply_bulk_stream_update(
    payload: BulkStreamUpdateRequest,
    db: AsyncSession = Depends(get_db),
    client: KeitaroClientProtocol = Depends(get_guarded_client),
) -> BulkStreamUpdateApplyResponse:
    """Применяет массовое обновление URL редиректа и/или GEO-фильтров потоков."""
    return await apply_bulk_stream_update_service(payload, db, client)


@router.get("/export")
async def export_campaigns_config(
    format: Literal["json", "csv"] = Query(default="json", description="Формат экспорта: json или csv"),  # noqa: A002
    campaign_ids: str | None = Query(default=None, description="ID кампаний через запятую (пусто = все)"),
    client: KeitaroClientProtocol = Depends(get_guarded_client),
) -> Response:
    """Экспортирует конфигурации кампаний и их потоков в JSON или CSV (бэкап/перенос)."""
    return await export_campaigns_service(format, campaign_ids, client)

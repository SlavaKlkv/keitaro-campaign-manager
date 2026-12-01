"""Роутер операций с кампаниями Keitaro — тонкий HTTP-слой над services.campaigns."""

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.database import get_db
from app.guarded_client import get_guarded_client
from app.keitaro import KeitaroClientProtocol
from app.schemas import (
    CampaignCreateRequest,
    CampaignCreateResponse,
    CampaignStateUpdateResponse,
    CampaignSummary,
    CampaignUpdateRequest,
)
from app.services.campaigns import (
    create_campaign_service,
    get_campaign_detail_service,
    list_campaigns_service,
    set_campaign_state_service,
    update_campaign_service,
)

router = APIRouter(prefix="/campaigns", tags=["campaigns"])


@router.get("", response_model=list[CampaignSummary])
async def list_campaigns(
    limit: int = Query(default=200, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    client: KeitaroClientProtocol = Depends(get_guarded_client),
) -> list[CampaignSummary]:
    """Возвращает список активных/архивных кампаний из Keitaro."""
    return await list_campaigns_service(client, get_settings(), limit=limit, offset=offset)


@router.post("", response_model=CampaignCreateResponse, status_code=status.HTTP_201_CREATED)
async def create_campaign(
    payload: CampaignCreateRequest,
    db: AsyncSession = Depends(get_db),
    client: KeitaroClientProtocol = Depends(get_guarded_client),
) -> CampaignCreateResponse:
    """Создаёт кампанию (ротация по позиции, CPC) и 2 потока: Geo→SafeURL и Offer 100%."""
    return await create_campaign_service(payload, db, client, get_settings())


@router.get("/{id}", response_model=CampaignSummary)
async def get_campaign_detail(id: int, client: KeitaroClientProtocol = Depends(get_guarded_client)) -> CampaignSummary:
    """Возвращает карточку одной кампании по ID."""
    return await get_campaign_detail_service(id, client, get_settings())


@router.post("/{id}/enable", response_model=CampaignStateUpdateResponse)
async def enable_campaign(
    id: int, db: AsyncSession = Depends(get_db), client: KeitaroClientProtocol = Depends(get_guarded_client)
) -> CampaignStateUpdateResponse:
    """Включает кампанию в Keitaro."""
    return await set_campaign_state_service(id, "enable", db, client)


@router.post("/{id}/disable", response_model=CampaignStateUpdateResponse)
async def disable_campaign(
    id: int, db: AsyncSession = Depends(get_db), client: KeitaroClientProtocol = Depends(get_guarded_client)
) -> CampaignStateUpdateResponse:
    """Ставит кампанию на паузу в Keitaro."""
    return await set_campaign_state_service(id, "disable", db, client)


@router.put("/{id}", response_model=CampaignSummary)
async def update_campaign(
    id: int,
    payload: CampaignUpdateRequest,
    db: AsyncSession = Depends(get_db),
    client: KeitaroClientProtocol = Depends(get_guarded_client),
) -> CampaignSummary:
    """Обновляет параметры кампании (имя, домен, группу, источник трафика)."""
    return await update_campaign_service(id, payload, db, client, get_settings())

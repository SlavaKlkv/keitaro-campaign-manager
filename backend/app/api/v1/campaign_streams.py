"""Роутер потоков кампании — тонкий HTTP-слой над services.campaign_streams."""

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.database import get_db
from app.guarded_client import get_guarded_client
from app.keitaro import KeitaroClientProtocol
from app.schemas import (
    CampaignStreamsResponse,
    StreamReorderRequest,
    StreamReorderResponse,
    UpdateStreamOffersRequest,
    UpdateStreamOffersResponse,
)
from app.services.campaign_streams import (
    get_campaign_streams_service,
    reorder_campaign_streams_service,
    update_stream_offers_service,
)

router = APIRouter(prefix="/campaigns", tags=["campaigns"])


@router.get("/{id}/streams", response_model=CampaignStreamsResponse)
async def get_campaign_streams(
    id: int, db: AsyncSession = Depends(get_db), client: KeitaroClientProtocol = Depends(get_guarded_client)
) -> CampaignStreamsResponse:
    """Загружает карточку кампании и её потоки из Keitaro (FETCH STREAMS FROM KT), отслеживая внешние удаления."""
    return await get_campaign_streams_service(id, db, client, get_settings())


@router.put("/{campaign_id}/streams/reorder", response_model=StreamReorderResponse)
async def reorder_campaign_streams(
    campaign_id: int,
    payload: StreamReorderRequest,
    db: AsyncSession = Depends(get_db),
    client: KeitaroClientProtocol = Depends(get_guarded_client),
) -> StreamReorderResponse:
    """Обновляет позиции (position = 1..N) потоков кампании в Keitaro."""
    return await reorder_campaign_streams_service(campaign_id, payload, db, client)


@router.put("/{campaign_id}/streams/{stream_id}/offers", response_model=UpdateStreamOffersResponse)
async def update_stream_offers(
    campaign_id: int,
    stream_id: int,
    payload: UpdateStreamOffersRequest,
    db: AsyncSession = Depends(get_db),
    client: KeitaroClientProtocol = Depends(get_guarded_client),
) -> UpdateStreamOffersResponse:
    """Обновляет список офферов и долей потока в Keitaro (PUSH TO KT) и фиксирует diff в журнале."""
    return await update_stream_offers_service(campaign_id, stream_id, payload, db, client)

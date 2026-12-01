"""Операции кампании: campaign_health."""

import asyncio
import logging
from typing import Any

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.database import get_db
from app.guarded_client import get_guarded_client
from app.health_audit import audit_campaign_streams
from app.keitaro import KeitaroClientProtocol, KeitaroError
from app.keitaro_helpers import extract_rows
from app.monitor import run_health_audit_and_notify
from app.schemas import (
    CampaignHealthSummary,
    HealthIssue,
    HealthNotifyResponse,
)
from app.services.keitaro_ops import (
    gather_bounded,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/campaigns", tags=["campaigns"])


@router.get("/health", response_model=dict[int, CampaignHealthSummary])
async def get_campaigns_health(
    limit: int = Query(default=40, ge=1, le=100), client: KeitaroClientProtocol = Depends(get_guarded_client)
) -> dict[int, CampaignHealthSummary]:
    """Проводит аудит здоровья потоков по списку активных кампаний."""
    campaigns_raw, offers_raw = await asyncio.gather(client.list_campaigns(limit=limit, offset=0), client.list_offers())
    offer_catalog: dict[int, dict[str, Any]] = {
        int(row["id"]): row for row in extract_rows(offers_raw) if row.get("id") is not None
    }
    campaigns = [
        row for row in extract_rows(campaigns_raw) if row.get("id") is not None and row.get("state") != "deleted"
    ]

    async def _audit_one(cid: int) -> tuple[int, CampaignHealthSummary]:
        try:
            streams_raw = await client.list_campaign_streams(cid)
            return (cid, audit_campaign_streams(extract_rows(streams_raw), offer_catalog))
        except KeitaroError as exc:
            return (
                cid,
                CampaignHealthSummary(
                    status="error",
                    issues=[
                        HealthIssue(
                            code="streams_fetch_failed",
                            severity="error",
                            stream_id=None,
                            message=f"Не удалось получить потоки кампании #{cid}: {exc.message}",
                        )
                    ],
                ),
            )

    results = await gather_bounded([_audit_one(int(c["id"])) for c in campaigns], limit=8)
    return dict(results)


@router.post("/health/notify", response_model=HealthNotifyResponse)
async def trigger_health_notify(
    db: AsyncSession = Depends(get_db), client: KeitaroClientProtocol = Depends(get_guarded_client)
) -> HealthNotifyResponse:
    """Запускает аудит здоровья всех кампаний и отправляет отчёт в Webhook / Telegram."""
    return await run_health_audit_and_notify(client, db, get_settings(), manual=True)

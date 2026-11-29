"""Агрегатор роутеров API v1 (/api/v1)."""

from fastapi import APIRouter

from app.api.v1.bulk import router as bulk_router
from app.api.v1.campaign_health import router as campaign_health_router
from app.api.v1.campaign_streams import router as campaign_streams_router
from app.api.v1.campaigns import router as campaigns_router
from app.api.v1.logs import router as logs_router
from app.api.v1.meta import router as meta_router
from app.api.v1.offers import router as offers_router
from app.api.v1.streams import router as streams_router
from app.api.v1.templates import router as templates_router

router = APIRouter(prefix="/api/v1")

# Порядок важен: bulk_router должен регистрироваться раньше campaigns_router,
# чтобы /campaigns/bulk*, /campaigns/diff* и /campaigns/export не перехватывались /campaigns/{id}.
router.include_router(meta_router)
router.include_router(offers_router)
router.include_router(bulk_router)
router.include_router(campaign_health_router)
router.include_router(campaign_streams_router)
router.include_router(campaigns_router)
router.include_router(streams_router)
router.include_router(templates_router)
router.include_router(logs_router)

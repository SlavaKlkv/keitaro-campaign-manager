"""Зависимости FastAPI для получения клиента Keitaro."""

from collections.abc import AsyncGenerator

from fastapi import HTTPException, status

from app.config import get_settings
from app.demo_keitaro import DemoKeitaroClient, get_demo_keitaro_client
from app.keitaro import KeitaroClient
from app.profiles import resolve_profile


async def get_keitaro_client() -> AsyncGenerator[KeitaroClient | DemoKeitaroClient]:
    """Создаёт и корректно закрывает клиент Keitaro с учётом выбранного профиля (X-Keitaro-Profile)."""
    settings = get_settings()
    profile = resolve_profile(settings)
    if profile.demo_mode:
        yield get_demo_keitaro_client()
        return

    if not profile.base_url or not profile.api_key:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Учётные данные Keitaro (KEITARO_BASE_URL / KEITARO_API_KEY) не настроены",
        )
    async with KeitaroClient(settings, base_url=profile.base_url, api_key=profile.api_key) as client:
        yield client

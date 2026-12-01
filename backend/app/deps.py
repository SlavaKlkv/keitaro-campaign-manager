"""Зависимости FastAPI для получения переиспользуемого клиента Keitaro."""

from collections.abc import AsyncGenerator

from app.config import get_settings
from app.demo_keitaro import get_demo_keitaro_client
from app.exceptions import ServiceUnavailableError
from app.keitaro import KeitaroClient, KeitaroClientProtocol
from app.profiles import resolve_profile

_client_pool: dict[tuple[str, str, float, int, int, int, float], KeitaroClient] = {}


async def close_all_keitaro_clients() -> None:
    """Закрывает все переиспользуемые клиенты Keitaro при остановке приложения."""
    clients = list(_client_pool.values())
    _client_pool.clear()
    for client in clients:
        await client.close()


async def get_keitaro_client() -> AsyncGenerator[KeitaroClientProtocol]:
    """Возвращает клиент Keitaro с переиспользованием HTTP-пула для активного профиля."""
    settings = get_settings()
    profile = resolve_profile(settings)
    if profile.demo_mode:
        yield get_demo_keitaro_client(profile.id)
        return

    if not profile.base_url or not profile.api_key:
        raise ServiceUnavailableError("Учётные данные Keitaro (KEITARO_BASE_URL / KEITARO_API_KEY) не настроены")

    pool_key = (
        profile.base_url,
        profile.api_key,
        settings.keitaro_timeout_seconds,
        settings.keitaro_max_retries,
        settings.keitaro_max_concurrent_requests,
        settings.keitaro_circuit_failure_threshold,
        settings.keitaro_circuit_cooldown_seconds,
    )
    client = _client_pool.get(pool_key)
    if client is None:
        client = KeitaroClient(settings, base_url=profile.base_url, api_key=profile.api_key)
        _client_pool[pool_key] = client
    yield client

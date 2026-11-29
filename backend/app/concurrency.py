"""Версии конфигурации и межпроцессные блокировки записей кампаний."""

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
import hashlib
import json
from typing import Any

from sqlalchemy import text
from sqlalchemy.engine import URL
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine

from app.exceptions import AppError, ConflictError, NotFoundError
from app.keitaro import KeitaroClientProtocol
from app.keitaro_helpers import extract_rows
from app.profiles import get_active_profile_id

# Поля конфигурации: статистика и время чтения не меняют версию черновика.
_CAMPAIGN_FIELDS = (
    "id",
    "name",
    "alias",
    "state",
    "domain_id",
    "group_id",
    "traffic_source_id",
    "type",
    "cost_type",
    "cost_value",
    "cost_currency",
    "parameters",
    "tokens",
    "postbacks",
)
_STREAM_FIELDS = (
    "id",
    "campaign_id",
    "name",
    "type",
    "schema",
    "state",
    "position",
    "weight",
    "action_type",
    "action_payload",
    "action_options",
    "filter_or",
    "collect_clicks",
    "offer_selection",
    "filters",
    "offers",
    "landings",
    "triggers",
)
_ROW_IGNORED = {"created_at", "updated_at", "name", "country", "group", "group_id", "id", "stream_id"}


def configuration_version(campaign: dict[str, Any], streams: list[dict[str, Any]]) -> str:
    """Хэширует параметры кампании и потоков, сохраняя значимый порядок фильтров/офферов."""

    def stream_config(row: dict[str, Any]) -> dict[str, Any]:
        result = {key: row.get(key) for key in _STREAM_FIELDS}
        for key in ("offers", "landings", "filters", "triggers"):
            result[key] = (
                [
                    {
                        k: v
                        for k, v in item.items()
                        if k
                        not in (
                            _ROW_IGNORED
                            if key in ("offers", "landings")
                            else {"id", "stream_id", "created_at", "updated_at"}
                        )
                    }
                    for item in row.get(key, [])
                    if isinstance(item, dict)
                ]
                if isinstance(row.get(key), list)
                else []
            )
        return result

    payload = {
        "profile": get_active_profile_id(),
        "campaign": {key: campaign.get(key) for key in _CAMPAIGN_FIELDS},
        "streams": [stream_config(row) for row in sorted(streams, key=lambda row: int(row.get("id") or 0))],
    }
    return hashlib.sha256(
        json.dumps(payload, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()
    ).hexdigest()


async def read_version(client: KeitaroClientProtocol, campaign_id: int) -> str:
    """Читает текущее состояние непосредственно из Keitaro."""
    campaign, streams = await asyncio.gather(
        client.get_campaign(campaign_id), client.list_campaign_streams(campaign_id)
    )
    if not isinstance(campaign, dict) or campaign.get("id") is None:
        raise NotFoundError(f"Кампания #{campaign_id} не найдена")
    return configuration_version(campaign, extract_rows(streams))


_lock_engines: dict[str, AsyncEngine] = {}
_local_locks: dict[tuple[str, int], asyncio.Lock] = {}


async def close_lock_engines() -> None:
    """Освобождает отдельный пул блокировок при остановке приложения."""
    engines = list(_lock_engines.values())
    _lock_engines.clear()
    _local_locks.clear()
    for engine in engines:
        await engine.dispose()


def _key(profile: str, campaign_id: int) -> int:
    return int.from_bytes(
        hashlib.sha256(f"kt-studio:{profile}:{campaign_id}".encode()).digest()[:8], "big", signed=True
    )


@asynccontextmanager
async def campaign_locks(url: URL, campaign_ids: list[int], *, scope: str | None = None) -> AsyncIterator[None]:
    """Session-level advisory locks держатся без открытой SQL-транзакции во время HTTP I/O."""
    profile = scope or get_active_profile_id()
    ids = sorted(set(campaign_ids))
    if not ids:
        yield
        return
    if url.get_backend_name() == "sqlite":
        # Только для изолированных unit/API-тестов; production использует PostgreSQL.
        locks = [_local_locks.setdefault((profile, cid), asyncio.Lock()) for cid in ids]
        acquired: list[asyncio.Lock] = []
        try:
            for lock in locks:
                if lock.locked():
                    raise ConflictError(
                        "Кампания сейчас сохраняется другим оператором. Повторите загрузку.", code="campaign_busy"
                    )
                await lock.acquire()
                acquired.append(lock)
            yield
        finally:
            for lock in reversed(acquired):
                lock.release()
        return
    engine_key = url.render_as_string(hide_password=False)
    engine = _lock_engines.get(engine_key)
    if engine is None:
        # Отдельный пул не позволяет ожидающим записи занять все ORM-соединения.
        engine = create_async_engine(
            url, pool_size=8, max_overflow=0, pool_timeout=5, isolation_level="AUTOCOMMIT", pool_pre_ping=True
        )
        _lock_engines[engine_key] = engine
    async with engine.connect() as connection:
        acquired_keys: list[int] = []
        try:
            for cid in ids:
                key = _key(profile, cid)
                if not await connection.scalar(text("SELECT pg_try_advisory_lock(:key)"), {"key": key}):
                    raise ConflictError(f"Кампания #{cid} сейчас сохраняется другим оператором.", code="campaign_busy")
                acquired_keys.append(key)
            yield
        finally:

            async def release() -> None:
                try:
                    for key in reversed(acquired_keys):
                        await connection.execute(text("SELECT pg_advisory_unlock(:key)"), {"key": key})
                except BaseException:
                    # Соединение с неосвобождённой session-блокировкой нельзя возвращать в пул.
                    await connection.invalidate()
                    raise

            task = asyncio.create_task(release())
            try:
                await asyncio.shield(task)
            except asyncio.CancelledError:
                await task
                raise


class VersionRequiredError(AppError):
    """Условная запись требует версии, полученной при чтении."""

    status_code = 428
    code = "campaign_version_required"

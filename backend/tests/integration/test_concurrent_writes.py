"""Настоящие PostgreSQL-блокировки и одновременные HTTP-запросы двух операторов."""

import asyncio
from collections.abc import AsyncGenerator
from typing import Any

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker

from app.concurrency import _key, campaign_locks
from app.database import get_db
from app.demo_keitaro import DemoKeitaroClient
from app.deps import get_keitaro_client
from app.main import app

pytestmark = pytest.mark.postgres


class PausedTracker(DemoKeitaroClient):
    """Удерживает первую запись на HTTP-границе для воспроизводимой гонки."""

    def __init__(self) -> None:
        super().__init__()
        self.entered = asyncio.Event()
        self.release = asyncio.Event()
        self.pause = True

    async def update_stream(self, stream_id: int, payload: dict[str, Any]) -> Any:
        if stream_id == 1002 and self.pause:
            self.entered.set()
            await self.release.wait()
        return await super().update_stream(stream_id, payload)


async def test_two_operators_and_independent_campaigns(
    postgres_sessions: tuple[AsyncEngine, async_sessionmaker[AsyncSession]],
) -> None:
    _, sessions = postgres_sessions
    tracker = PausedTracker()

    async def db() -> AsyncGenerator[AsyncSession]:
        async with sessions() as session:
            yield session

    async def kt() -> AsyncGenerator[DemoKeitaroClient]:
        yield tracker

    app.dependency_overrides[get_db] = db
    app.dependency_overrides[get_keitaro_client] = kt
    first: asyncio.Task[httpx.Response] | None = None
    try:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app), base_url="http://test") as client:
            baseline = (await client.get("/api/v1/campaigns/101/streams")).json()["revision"]
            payload = {"offers": [{"offer_id": 18001, "share": 70}, {"offer_id": 18002, "share": 30}]}
            first = asyncio.create_task(
                client.put(
                    "/api/v1/campaigns/101/streams/1002/offers",
                    json=payload,
                    headers={"If-Match": baseline, "X-Actor": "alice"},
                )
            )
            await asyncio.wait_for(tracker.entered.wait(), timeout=5)
            busy = await client.put("/api/v1/campaigns/101", json={"name": "bob"}, headers={"If-Match": baseline})
            assert busy.status_code == 409 and busy.json()["code"] == "campaign_busy"
            # Пока первый оператор ждёт Keitaro, event loop и другая кампания доступны.
            health = await asyncio.wait_for(client.get("/health"), timeout=2)
            assert health.status_code == 200
            other = (await client.get("/api/v1/campaigns/102")).json()
            changed = await asyncio.wait_for(
                client.put(
                    "/api/v1/campaigns/102", json={"name": "independent"}, headers={"If-Match": other["revision"]}
                ),
                timeout=2,
            )
            assert changed.status_code == 200
            tracker.release.set()
            assert (await first).status_code == 200
            stale = await client.put("/api/v1/campaigns/101", json={"name": "bob"}, headers={"If-Match": baseline})
            assert stale.status_code == 409 and stale.json()["code"] == "campaign_version_conflict"
            current = (await client.get("/api/v1/campaigns/101/streams")).json()
            assert next(s for s in current["streams"] if s["id"] == 1002)["offers"][0]["share"] == 70
            tracker.pause = False
            assert (
                await client.put(
                    "/api/v1/campaigns/101", json={"name": "bob reloaded"}, headers={"If-Match": current["revision"]}
                )
            ).status_code == 200
    finally:
        tracker.release.set()
        if first is not None:
            await asyncio.gather(first, return_exceptions=True)
        app.dependency_overrides.clear()


async def test_locks_are_postgres_session_locks_and_release_after_error(
    postgres_sessions: tuple[AsyncEngine, async_sessionmaker[AsyncSession]],
) -> None:
    engine, _ = postgres_sessions
    key = _key("default", 101)
    async with engine.connect() as independent:
        with pytest.raises(RuntimeError):
            async with campaign_locks(engine.url, [101]):
                assert await independent.scalar(text("SELECT pg_try_advisory_lock(:key)"), {"key": key}) is False
                raise RuntimeError("upstream failure")
        assert await independent.scalar(text("SELECT pg_try_advisory_lock(:key)"), {"key": key}) is True
        await independent.execute(text("SELECT pg_advisory_unlock(:key)"), {"key": key})


async def test_cancelled_request_releases_all_locks(
    postgres_sessions: tuple[AsyncEngine, async_sessionmaker[AsyncSession]],
) -> None:
    engine, _ = postgres_sessions
    entered = asyncio.Event()

    async def writer() -> None:
        async with campaign_locks(engine.url, [101, 102]):
            entered.set()
            await asyncio.Event().wait()

    task = asyncio.create_task(writer())
    await asyncio.wait_for(entered.wait(), timeout=5)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    # Повторный запрос через независимое соединение получает обе блокировки.
    async with engine.connect() as independent:
        for cid in (101, 102):
            key = _key("default", cid)
            assert await independent.scalar(text("SELECT pg_try_advisory_lock(:key)"), {"key": key}) is True
            await independent.execute(text("SELECT pg_advisory_unlock(:key)"), {"key": key})


async def test_tracker_aliases_share_locks_but_other_trackers_do_not(
    postgres_sessions: tuple[AsyncEngine, async_sessionmaker[AsyncSession]],
) -> None:
    engine, _ = postgres_sessions
    from app.exceptions import ConflictError

    async with campaign_locks(engine.url, [101], scope="https://same-tracker"):
        with pytest.raises(ConflictError):
            async with campaign_locks(engine.url, [101], scope="https://same-tracker"):
                pytest.fail("Два запроса получили блокировку одной кампании")
        async with campaign_locks(engine.url, [101], scope="https://other-tracker"):
            pass

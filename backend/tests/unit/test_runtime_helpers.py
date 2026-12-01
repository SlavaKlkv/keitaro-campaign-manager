"""Unit-тесты пула клиентов Keitaro, хелперов нормализации и фонового Health-мониторинга."""

import asyncio
from contextlib import nullcontext
from types import SimpleNamespace
from typing import Any

import pytest

from app import deps, monitor
from app.exceptions import ServiceUnavailableError
from app.keitaro_helpers import build_tracking_url, extract_rows, pick_default_id
from app.profiles import KeitaroProfile, current_profile_id


def _settings() -> Any:
    return SimpleNamespace(
        keitaro_timeout_seconds=5.0,
        keitaro_max_retries=1,
        keitaro_max_concurrent_requests=4,
        keitaro_circuit_failure_threshold=3,
        keitaro_circuit_cooldown_seconds=30.0,
    )


# --- deps.get_keitaro_client ---


async def _first(gen: Any) -> Any:
    return await gen.__anext__()


async def test_get_keitaro_client_returns_demo_client(monkeypatch: pytest.MonkeyPatch) -> None:
    profile = KeitaroProfile(id="default", name="Demo", base_url="", api_key="", demo_mode=True)
    monkeypatch.setattr(deps, "get_settings", _settings)
    monkeypatch.setattr(deps, "resolve_profile", lambda _s: profile)
    sentinel = object()
    monkeypatch.setattr(deps, "get_demo_keitaro_client", lambda pid: sentinel)
    assert await _first(deps.get_keitaro_client()) is sentinel


async def test_get_keitaro_client_without_credentials_returns_503(monkeypatch: pytest.MonkeyPatch) -> None:
    profile = KeitaroProfile(id="default", name="Default", base_url="", api_key="")
    monkeypatch.setattr(deps, "get_settings", _settings)
    monkeypatch.setattr(deps, "resolve_profile", lambda _s: profile)
    with pytest.raises(ServiceUnavailableError) as exc_info:
        await _first(deps.get_keitaro_client())
    assert exc_info.value.status_code == 503


async def test_get_keitaro_client_reuses_pool_and_closes_all(monkeypatch: pytest.MonkeyPatch) -> None:
    created: list[Any] = []

    class FakeClient:
        def __init__(self, _settings: Any, *, base_url: str, api_key: str) -> None:
            self.closed = False
            created.append(self)

        async def close(self) -> None:
            self.closed = True

    profile = KeitaroProfile(id="default", name="Default", base_url="https://kt.example", api_key="k")
    monkeypatch.setattr(deps, "get_settings", _settings)
    monkeypatch.setattr(deps, "resolve_profile", lambda _s: profile)
    monkeypatch.setattr(deps, "KeitaroClient", FakeClient)
    monkeypatch.setattr(deps, "_client_pool", {})

    first = await _first(deps.get_keitaro_client())
    second = await _first(deps.get_keitaro_client())
    assert first is second
    assert len(created) == 1

    await deps.close_all_keitaro_clients()
    assert created[0].closed is True
    assert deps._client_pool == {}


# --- keitaro_helpers ---


@pytest.mark.parametrize(
    ("payload", "expected"),
    [
        ([{"id": 1}, "junk", {"id": 2}], [{"id": 1}, {"id": 2}]),
        ({"streams": [{"id": 3}, 5]}, [{"id": 3}]),
        ({"data": [{"id": 4}]}, [{"id": 4}]),
        ({"unknown": [{"id": 5}]}, []),
        (None, []),
    ],
)
def test_extract_rows(payload: Any, expected: list[dict[str, Any]]) -> None:
    assert extract_rows(payload) == expected


@pytest.mark.parametrize(
    ("domain", "alias", "expected"),
    [
        ("track.example.com", "abc", "https://track.example.com/abc"),
        ("http://track.example.com/", "/abc", "http://track.example.com/abc"),
        (None, "abc", None),
        ("track.example.com", "", None),
    ],
)
def test_build_tracking_url(domain: str | None, alias: str | None, expected: str | None) -> None:
    assert build_tracking_url(domain, alias) == expected


def test_pick_default_id_priority() -> None:
    rows = [{"id": 1, "state": "disabled", "name": "A"}, {"id": 2, "state": "active", "name": "Main"}]
    assert pick_default_id([]) is None
    assert pick_default_id(rows, ("main",)) == 2
    assert pick_default_id(rows) == 2
    assert pick_default_id([{"id": 7, "state": "disabled"}]) == 7
    assert pick_default_id([{"name": "no id"}]) is None


# --- monitor.health_monitor_loop ---


async def test_health_monitor_loop_audits_profiles_and_survives_errors(monkeypatch: pytest.MonkeyPatch) -> None:
    profiles = [
        KeitaroProfile(id="default", name="Demo", base_url="", api_key="", demo_mode=True),
        KeitaroProfile(id="live", name="Live", base_url="https://kt.example", api_key="k"),
        KeitaroProfile(id="empty", name="Empty", base_url="", api_key=""),
    ]
    calls: list[tuple[str, str | None]] = []
    sleeps = 0

    async def fake_sleep(_seconds: float) -> None:
        nonlocal sleeps
        sleeps += 1
        if sleeps > 1:
            raise asyncio.CancelledError

    async def fake_audit(client: Any, _db: Any, _settings: Any, *, manual: bool, profile_name: str | None) -> None:
        assert manual is False
        calls.append((current_profile_id.get(), profile_name))
        if client == "live-client":
            raise RuntimeError("upstream down")

    class FakeLiveClient:
        def __init__(self, _settings: Any, *, base_url: str, api_key: str) -> None:
            pass

        async def __aenter__(self) -> str:
            return "live-client"

        async def __aexit__(self, *_args: object) -> None:
            return None

    monkeypatch.setattr(monitor.asyncio, "sleep", fake_sleep)
    monkeypatch.setattr(monitor, "get_settings", _settings)
    monkeypatch.setattr(monitor, "list_configured_profiles", lambda _s: profiles)
    monkeypatch.setattr(monitor, "get_demo_keitaro_client", lambda _pid: "demo-client")
    monkeypatch.setattr(monitor, "SessionLocal", lambda: nullcontext(None))
    monkeypatch.setattr(monitor, "KeitaroClient", FakeLiveClient)
    monkeypatch.setattr(monitor, "run_health_audit_and_notify", fake_audit)

    with pytest.raises(asyncio.CancelledError):
        await monitor.health_monitor_loop(1)

    # Ошибка live-профиля не прерывает цикл, профиль без учётных данных пропускается.
    assert calls == [("default", "Demo"), ("live", "Live")]
    assert current_profile_id.get() == ""


async def test_stop_background_task_handles_none_and_cancels() -> None:
    await monitor.stop_background_task(None)
    task = asyncio.create_task(asyncio.sleep(10))
    await monitor.stop_background_task(task)
    assert task.cancelled()

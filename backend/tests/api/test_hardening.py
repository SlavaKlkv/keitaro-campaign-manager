"""API-тесты надёжности, безопасности, изоляции профилей и корректного отката операций."""

from collections.abc import AsyncGenerator
import json
from typing import Any

from fastapi.testclient import TestClient
from pydantic import SecretStr
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.demo_keitaro import DemoKeitaroClient, get_demo_keitaro_client
from app.deps import get_keitaro_client
from app.keitaro import KeitaroError
from app.main import app
from app.models import StreamOfferSnapshot


@pytest.fixture()
def demo_api_client(api_client: TestClient) -> TestClient:
    """TestClient с принудительно подключённым DemoKeitaroClient."""

    async def _override_keitaro() -> AsyncGenerator[DemoKeitaroClient]:
        yield get_demo_keitaro_client()

    app.dependency_overrides[get_keitaro_client] = _override_keitaro
    return api_client


def test_request_id_and_security_headers(demo_api_client: TestClient) -> None:
    """Middleware проставляет X-Request-ID (или сохраняет переданный) и security-заголовки."""
    resp_auto = demo_api_client.get("/health")
    assert resp_auto.status_code == 200
    assert resp_auto.headers.get("X-Request-ID")
    assert resp_auto.headers.get("X-Content-Type-Options") == "nosniff"
    assert resp_auto.headers.get("X-Frame-Options") == "DENY"

    resp_custom = demo_api_client.get("/health", headers={"X-Request-ID": "trace-abc-123"})
    assert resp_custom.status_code == 200
    assert resp_custom.headers.get("X-Request-ID") == "trace-abc-123"


async def test_push_without_prior_fetch_saves_snapshots_and_delete_cleans_up(
    demo_api_client: TestClient,
    db_session: AsyncSession,
) -> None:
    """PUSH TO KT без предварительного GET /streams не падает на дубликатах, а DELETE чистит снимки."""
    push_resp = demo_api_client.put(
        "/api/v1/campaigns/101/streams/1002/offers",
        json={
            "offers": [
                {"offer_id": 18001, "share": 50, "state": "active"},
                {"offer_id": 18003, "share": 50, "state": "active"},
            ]
        },
    )
    assert push_resp.status_code == 200

    snaps_after_push = (
        await db_session.scalars(select(StreamOfferSnapshot).where(StreamOfferSnapshot.stream_id == 1002))
    ).all()
    assert {s.offer_id for s in snaps_after_push} == {18001, 18002, 18003}

    del_stream = demo_api_client.delete("/api/v1/streams/1002")
    assert del_stream.status_code == 200
    snaps_after_stream_del = (
        await db_session.scalars(select(StreamOfferSnapshot).where(StreamOfferSnapshot.stream_id == 1002))
    ).all()
    assert snaps_after_stream_del == []

    # Создаём снимок для кампании #102 и проверяем очистку при DELETE /campaigns/102
    assert demo_api_client.get("/api/v1/campaigns/102/streams").status_code == 200
    assert (
        len((await db_session.scalars(select(StreamOfferSnapshot).where(StreamOfferSnapshot.campaign_id == 102))).all())
        == 2
    )
    assert demo_api_client.delete("/api/v1/campaigns/102").status_code == 200
    assert (
        await db_session.scalars(select(StreamOfferSnapshot).where(StreamOfferSnapshot.campaign_id == 102))
    ).all() == []


def test_bulk_create_and_clone_rollback_via_delete_on_stream_failure(api_client: TestClient) -> None:
    """При ошибке создания потока в bulk-create и clone-geos созданная кампания откатывается через DELETE."""

    class BrokenStreamBulkClient(DemoKeitaroClient):
        def __init__(self) -> None:
            super().__init__()
            self.deleted_ids: list[int] = []
            self.stream_calls = 0

        async def create_stream(self, payload: dict[str, Any]) -> dict[str, Any]:
            self.stream_calls += 1
            if self.stream_calls % 2 == 0:
                raise KeitaroError("Stream 2 failed", status_code=502)
            return await super().create_stream(payload)

        async def delete_campaign(self, campaign_id: int) -> None:
            self.deleted_ids.append(campaign_id)
            await super().delete_campaign(campaign_id)

    broken = BrokenStreamBulkClient()

    async def _override() -> AsyncGenerator[BrokenStreamBulkClient]:
        yield broken

    app.dependency_overrides[get_keitaro_client] = _override
    try:
        bulk_resp = api_client.post(
            "/api/v1/campaigns/bulk",
            json={
                "domain_id": 10,
                "group_id": 21,
                "traffic_source_id": 31,
                "items": [{"name": "Broken Row", "country_code": "RO", "offer_id": 18001}],
            },
        )
        assert bulk_resp.status_code == 200
        assert bulk_resp.json()["failed"] == 1
        assert len(broken.deleted_ids) == 1

        clone_resp = api_client.post(
            "/api/v1/campaigns/101/clone-geos",
            json={"country_codes": ["DE"]},
        )
        assert clone_resp.status_code == 200
        assert clone_resp.json()["failed"] == 1
        assert len(broken.deleted_ids) == 2
    finally:
        app.dependency_overrides.pop(get_keitaro_client, None)


def test_meta_profile_demo_mode_reflects_active_profile(
    api_client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """GET /api/v1/meta отражает demo_mode активного профиля даже при DEMO_MODE=false."""
    profiles_json = json.dumps(
        [
            {
                "id": "sandbox",
                "name": "Sandbox Demo",
                "base_url": "https://sandbox.example.com",
                "api_key": "",
                "demo_mode": True,
            }
        ]
    )
    monkeypatch.setenv("DEMO_MODE", "false")
    monkeypatch.setenv("KEITARO_BASE_URL", "https://prod.example.com")
    monkeypatch.setenv("KEITARO_API_KEY", "prod-key")
    monkeypatch.setenv("KEITARO_PROFILES_JSON", profiles_json)
    get_settings.cache_clear()
    try:
        resp = api_client.get("/api/v1/meta", headers={"X-Keitaro-Profile": "sandbox"})
        assert resp.status_code == 200
        data = resp.json()
        assert data["demo_mode"] is True
        assert data["cached"] is False

        resp_cached = api_client.get("/api/v1/meta", headers={"X-Keitaro-Profile": "sandbox"})
        assert resp_cached.status_code == 200
        assert resp_cached.json()["cached"] is True
        assert resp_cached.json()["demo_mode"] is True
    finally:
        get_settings.cache_clear()


def test_validation_guards_redirect_url_template_size_and_export_ids(demo_api_client: TestClient) -> None:
    """Проверяет валидацию javascript: URL, лимит размера шаблона и некорректные campaign_ids при экспорте."""
    bad_url = demo_api_client.post(
        "/api/v1/campaigns/bulk-stream-update/preview",
        json={"campaign_ids": [101], "redirect_url": "javascript:alert(1)"},
    )
    assert bad_url.status_code == 422

    oversized_tpl = demo_api_client.post(
        "/api/v1/templates",
        json={"name": "Too Big", "kind": "campaign", "payload": {"blob": "x" * 70000}},
    )
    assert oversized_tpl.status_code == 422

    bad_export = demo_api_client.get("/api/v1/campaigns/export?campaign_ids=101,abc")
    assert bad_export.status_code == 422


def test_logs_like_escaping_and_csv_formula_neutralization(demo_api_client: TestClient) -> None:
    """Поиск по '%' в логах не матчит все строки, а CSV-экспорт нейтрализует формулы."""
    demo_api_client.post(
        "/api/v1/campaigns/101/disable",
        headers={"X-Actor": "=CMD()"},
    )
    demo_api_client.post(
        "/api/v1/campaigns/101/enable",
        headers={"X-Actor": "normal_user"},
    )

    wildcard_search = demo_api_client.get("/api/v1/logs?search=%25")
    assert wildcard_search.status_code == 200
    assert wildcard_search.json() == []

    csv_logs = demo_api_client.get("/api/v1/logs/export?format=csv")
    assert csv_logs.status_code == 200
    assert "'=CMD()" in csv_logs.text
    assert "\n=CMD()" not in csv_logs.text

    # Проверяем защиту CSV-экспорта кампаний
    demo_client = get_demo_keitaro_client()
    demo_client._campaigns[101]["name"] = '=HYPERLINK("http://evil","click")'
    csv_campaigns = demo_api_client.get("/api/v1/campaigns/export?format=csv&campaign_ids=101")
    assert csv_campaigns.status_code == 200
    assert "'=HYPERLINK" in csv_campaigns.text


def test_partial_auth_config_warns_without_blocking(
    demo_api_client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """При неполной конфигурации Basic Auth (только AUTH_USERNAME) эндпоинты остаются доступными."""
    custom = get_settings().model_copy(update={"auth_username": "only_user", "auth_password": SecretStr("")})
    monkeypatch.setattr("app.main.get_settings", lambda: custom)
    resp = demo_api_client.get("/api/v1/meta")
    assert resp.status_code == 200

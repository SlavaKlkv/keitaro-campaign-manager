"""API-тесты аудита здоровья кампаний."""

from collections.abc import AsyncGenerator
import json
from typing import Any

from fastapi.testclient import TestClient
import pytest

from app.config import get_settings
from app.demo_keitaro import get_demo_keitaro_client
from app.deps import get_keitaro_client
from app.keitaro import KeitaroError
from app.main import app


class FakeAnalyticsKeitaro:
    """Фейковый клиент Keitaro с проблемными потоками для аудита."""

    def __init__(self) -> None:
        self.base_url = "https://keitaro.example.com"

    async def list_campaigns(self, limit: int | None = None, offset: int | None = None) -> list[dict[str, Any]]:
        return [
            {"id": 101, "name": "Healthy Camp", "state": "active"},
            {"id": 102, "name": "Broken Camp", "state": "active"},
        ]

    async def get_campaign(self, campaign_id: int) -> dict[str, Any]:
        return {"id": campaign_id, "name": f"Camp #{campaign_id}", "state": "active"}

    async def list_offers(self) -> list[dict[str, Any]]:
        return [
            {"id": 18001, "name": "Active Offer", "state": "active", "country": ["RO"]},
            {"id": 18002, "name": "Archived Offer", "state": "archived", "country": ["RO"]},
        ]

    async def list_campaign_streams(self, campaign_id: int) -> list[dict[str, Any]]:
        if campaign_id == 101:
            return [
                {
                    "id": 1,
                    "campaign_id": 101,
                    "name": "Офферы",
                    "schema": "landings",
                    "state": "active",
                    "offers": [{"offer_id": 18001, "share": 100, "state": "active"}],
                }
            ]
        return [
            {
                "id": 2,
                "campaign_id": 102,
                "name": "Офферы",
                "schema": "landings",
                "state": "active",
                "offers": [
                    {"offer_id": 18001, "share": 40, "state": "active"},
                    {"offer_id": 18002, "share": 40, "state": "active"},
                ],
            }
        ]


def test_campaign_health_endpoint(api_client: TestClient) -> None:
    """GET /health и GET /streams возвращают корректную сводку здоровья."""
    fake = FakeAnalyticsKeitaro()

    async def _override() -> AsyncGenerator[FakeAnalyticsKeitaro]:
        yield fake

    app.dependency_overrides[get_keitaro_client] = _override
    try:
        health_resp = api_client.get("/api/v1/campaigns/health")
        assert health_resp.status_code == 200
        health_map = health_resp.json()
        assert health_map["101"]["status"] == "ok"
        assert health_map["102"]["status"] == "error"
        assert {i["code"] for i in health_map["102"]["issues"]} == {
            "archived_or_deleted_offer",
            "invalid_share_sum",
        }

        streams_resp = api_client.get("/api/v1/campaigns/102/streams")
        assert streams_resp.status_code == 200
        assert streams_resp.json()["health"]["status"] == "error"
    finally:
        app.dependency_overrides.pop(get_keitaro_client, None)


def test_campaign_health_reports_error_when_streams_fetch_fails(api_client: TestClient) -> None:
    """GET /health не маскирует ошибку получения потоков как 'ok'."""

    class FailingStreamsKeitaro(FakeAnalyticsKeitaro):
        async def list_campaign_streams(self, campaign_id: int) -> list[dict[str, Any]]:
            if campaign_id == 102:
                raise KeitaroError("Upstream timeout", status_code=502)
            return await super().list_campaign_streams(campaign_id)

    fake = FailingStreamsKeitaro()

    async def _override() -> AsyncGenerator[FakeAnalyticsKeitaro]:
        yield fake

    app.dependency_overrides[get_keitaro_client] = _override
    try:
        health_resp = api_client.get("/api/v1/campaigns/health")
        assert health_resp.status_code == 200
        health_map = health_resp.json()
        assert health_map["101"]["status"] == "ok"
        assert health_map["102"]["status"] == "error"
        assert [i["code"] for i in health_map["102"]["issues"]] == ["streams_fetch_failed"]
    finally:
        app.dependency_overrides.pop(get_keitaro_client, None)


def test_multi_tracker_profiles_and_health_notify(
    demo_api_client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Проверяет список профилей трекера без секретов и ручной запуск POST /api/v1/campaigns/health/notify."""
    profiles_json = json.dumps(
        [
            {
                "id": "stage",
                "name": "Stage Demo",
                "base_url": "https://stage.example.com",
                "api_key": "super-secret-key",
                "demo_mode": True,
            }
        ]
    )
    monkeypatch.setenv("KEITARO_PROFILES_JSON", profiles_json)
    get_settings.cache_clear()
    try:
        profiles_resp = demo_api_client.get("/api/v1/meta/profiles")
        assert profiles_resp.status_code == 200
        profiles = profiles_resp.json()
        assert len(profiles) == 2
        assert "super-secret-key" not in profiles_resp.text

        meta_stage = demo_api_client.get(
            "/api/v1/meta",
            headers={"X-Keitaro-Profile": "stage"},
        )
        assert meta_stage.status_code == 200

        notify_resp = demo_api_client.post("/api/v1/campaigns/health/notify")
        assert notify_resp.status_code == 200
        data = notify_resp.json()
        assert data["checked_campaigns"] >= 1
        assert data["unhealthy_campaigns"] == 0

        # Симулируем проблему (пустой landings-поток) и проверяем фиксацию в issues_preview
        demo_client = get_demo_keitaro_client()
        demo_client._streams[1002]["offers"] = []
        notify_bad = demo_api_client.post("/api/v1/campaigns/health/notify")
        assert notify_bad.status_code == 200
        bad_data = notify_bad.json()
        assert bad_data["unhealthy_campaigns"] >= 1
        assert len(bad_data["issues_preview"]) >= 1
    finally:
        get_settings.cache_clear()

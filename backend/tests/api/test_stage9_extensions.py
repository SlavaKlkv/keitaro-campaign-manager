"""API-тесты расширений: шаблоны, reorder, журнал/экспорт, actor/auth, diff/align, массовые фильтры и профили."""

import base64
from collections.abc import AsyncGenerator
import json

from fastapi.testclient import TestClient
import pytest

from app.config import get_settings
from app.demo_keitaro import DemoKeitaroClient, get_demo_keitaro_client
from app.deps import get_keitaro_client
from app.main import app


@pytest.fixture()
def demo_api_client(api_client: TestClient) -> TestClient:
    """TestClient с принудительно подключённым in-memory DemoKeitaroClient."""

    async def _override_keitaro() -> AsyncGenerator[DemoKeitaroClient]:
        yield get_demo_keitaro_client()

    app.dependency_overrides[get_keitaro_client] = _override_keitaro
    return api_client


def test_templates_crud_campaign_and_split(demo_api_client: TestClient) -> None:
    """Проверяет создание, фильтрацию и удаление шаблонов кампаний и пресетов сплита."""
    cmp_tpl = demo_api_client.post(
        "/api/v1/templates",
        json={
            "name": "RO Nutra Default",
            "kind": "campaign",
            "payload": {"country_code": "RO", "offer_id": 18001},
        },
    )
    assert cmp_tpl.status_code == 201
    cmp_id = cmp_tpl.json()["id"]

    split_tpl = demo_api_client.post(
        "/api/v1/templates",
        json={
            "name": "60/40 Split",
            "kind": "split",
            "payload": {"offers": [{"offer_id": 18001, "share": 60}, {"offer_id": 18002, "share": 40}]},
        },
    )
    assert split_tpl.status_code == 201

    all_list = demo_api_client.get("/api/v1/templates")
    assert all_list.status_code == 200
    assert len(all_list.json()) == 2

    only_split = demo_api_client.get("/api/v1/templates?kind=split")
    assert only_split.status_code == 200
    assert len(only_split.json()) == 1
    assert only_split.json()[0]["name"] == "60/40 Split"

    deleted = demo_api_client.delete(f"/api/v1/templates/{cmp_id}")
    assert deleted.status_code == 200
    assert deleted.json()["deleted"] is True


def test_reorder_campaign_streams(demo_api_client: TestClient) -> None:
    """Проверяет изменение порядка потоков (position) через PUT /api/v1/campaigns/{id}/streams/reorder."""
    initial = demo_api_client.get("/api/v1/campaigns/101/streams").json()["streams"]
    ids_reversed = [s["id"] for s in reversed(initial)]

    resp = demo_api_client.put(
        "/api/v1/campaigns/101/streams/reorder",
        json={"stream_ids": ids_reversed},
    )
    assert resp.status_code == 200
    assert resp.json()["stream_ids"] == ids_reversed

    updated = demo_api_client.get("/api/v1/campaigns/101/streams").json()["streams"]
    assert [s["id"] for s in updated] == ids_reversed
    assert [s["position"] for s in updated] == list(range(1, len(ids_reversed) + 1))


def test_logs_filters_pagination_export_and_actor(demo_api_client: TestClient) -> None:
    """Проверяет запись X-Actor, фильтрацию, пагинацию (X-Total-Count) и экспорт CSV/JSON."""
    demo_api_client.post(
        "/api/v1/campaigns/101/disable",
        headers={"X-Actor": "alice"},
    )
    demo_api_client.post(
        "/api/v1/campaigns/101/enable",
        headers={"X-Actor": "bob"},
    )

    alice_logs = demo_api_client.get("/api/v1/logs?actor=alice&status=success&limit=10&offset=0")
    assert alice_logs.status_code == 200
    assert alice_logs.headers.get("X-Total-Count") == "1"
    rows = alice_logs.json()
    assert len(rows) == 1
    assert rows[0]["actor"] == "alice"

    search_logs = demo_api_client.get("/api/v1/logs?search=disabled&limit=1&offset=0")
    assert search_logs.status_code == 200
    assert len(search_logs.json()) == 1

    csv_export = demo_api_client.get("/api/v1/logs/export?format=csv&actor=alice")
    assert csv_export.status_code == 200
    assert "text/csv" in csv_export.headers["content-type"]
    assert "alice" in csv_export.text

    json_export = demo_api_client.get("/api/v1/logs/export?format=json&actor=bob")
    assert json_export.status_code == 200
    exported_items = json.loads(json_export.text)
    assert len(exported_items) == 1
    assert exported_items[0]["actor"] == "bob"


def test_basic_auth_protection(demo_api_client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    """При заданных AUTH_USERNAME и AUTH_PASSWORD эндпоинты /api/v1/* требуют Basic Auth, /health открыт."""
    monkeypatch.setenv("AUTH_USERNAME", "lead")
    monkeypatch.setenv("AUTH_PASSWORD", "secret123")
    get_settings.cache_clear()
    try:
        assert demo_api_client.get("/health").status_code == 200
        assert demo_api_client.get("/api/v1/meta").status_code == 401

        token = base64.b64encode(b"lead:secret123").decode("ascii")
        authed = demo_api_client.get(
            "/api/v1/meta",
            headers={"Authorization": f"Basic {token}"},
        )
        assert authed.status_code == 200
    finally:
        get_settings.cache_clear()


def test_campaign_diff_align_stream_update_and_export(demo_api_client: TestClient) -> None:
    """Проверяет Campaign Diff / Align, массовое обновление URL/GEO и экспорт конфигураций JSON/CSV."""
    diff_before = demo_api_client.post(
        "/api/v1/campaigns/diff",
        json={"reference_campaign_id": 101, "target_campaign_ids": [102]},
    )
    assert diff_before.status_code == 200
    assert diff_before.json()["targets"][0]["in_sync"] is False

    aligned = demo_api_client.post(
        "/api/v1/campaigns/diff/align",
        json={"reference_campaign_id": 101, "target_campaign_ids": [102]},
    )
    assert aligned.status_code == 200
    assert aligned.json()["succeeded"] == 1

    # Проверяем массовое обновление URL и GEO фильтров
    preview = demo_api_client.post(
        "/api/v1/campaigns/bulk-stream-update/preview",
        json={
            "campaign_ids": [101],
            "redirect_url": "https://safe.example.org",
            "add_countries": ["md"],
        },
    )
    assert preview.status_code == 200
    assert len(preview.json()["affected_streams"]) >= 1

    applied = demo_api_client.post(
        "/api/v1/campaigns/bulk-stream-update/apply",
        json={
            "campaign_ids": [101],
            "redirect_url": "https://safe.example.org",
            "add_countries": ["md"],
        },
    )
    assert applied.status_code == 200
    assert applied.json()["succeeded"] >= 1

    # Проверяем экспорт конфигураций
    exp_json = demo_api_client.get("/api/v1/campaigns/export?format=json&campaign_ids=101")
    assert exp_json.status_code == 200
    parsed = json.loads(exp_json.text)
    assert len(parsed) == 1
    assert parsed[0]["campaign"]["id"] == 101

    exp_csv = demo_api_client.get("/api/v1/campaigns/export?format=csv&campaign_ids=101")
    assert exp_csv.status_code == 200
    assert "https://safe.example.org" in exp_csv.text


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


def test_reorder_rejects_partial_stream_list(demo_api_client: TestClient) -> None:
    """Частичная перестановка не должна создавать одинаковые позиции потоков."""
    initial = demo_api_client.get("/api/v1/campaigns/101/streams").json()["streams"]
    response = demo_api_client.put("/api/v1/campaigns/101/streams/reorder", json={"stream_ids": [initial[0]["id"]]})
    assert response.status_code == 409
    assert demo_api_client.get("/api/v1/campaigns/101/streams").json()["streams"] == initial

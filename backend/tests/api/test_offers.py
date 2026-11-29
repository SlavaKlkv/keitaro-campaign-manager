"""API-тесты инспектора офферов и связанных массовых операций."""

from collections.abc import AsyncGenerator

from fastapi.testclient import TestClient

from app.demo_keitaro import DemoKeitaroClient
from app.deps import get_keitaro_client
from app.main import app


def test_offer_usage_inspector_and_bulk_cleanup(demo_api_client: TestClient) -> None:
    """Проверяет инспектор использования оффера и массовую уборку кампаний по префиксу."""
    usage = demo_api_client.get("/api/v1/offers/18001/usage")
    assert usage.status_code == 200
    data = usage.json()
    assert data["offer"]["id"] == 18001
    assert data["total_campaigns"] == 2
    assert data["total_streams"] == 2
    assert {u["campaign_id"] for u in data["usages"]} == {101, 102}

    not_found = demo_api_client.get("/api/v1/offers/999999/usage")
    assert not_found.status_code == 404

    preview = demo_api_client.post("/api/v1/campaigns/bulk-cleanup/preview", json={"prefix": "demo_RO"})
    assert preview.status_code == 200
    matched = preview.json()["matched_campaigns"]
    assert [m["campaign_id"] for m in matched] == [101]

    # Защита по префиксу: даже если передать 102 вручную, удалится только подходящая под префикс #101
    apply_res = demo_api_client.post(
        "/api/v1/campaigns/bulk-cleanup/apply",
        json={"prefix": "demo_RO", "campaign_ids": [101, 102]},
    )
    assert apply_res.status_code == 200
    assert apply_res.json()["succeeded"] == 1

    remaining_ids = [c["id"] for c in demo_api_client.get("/api/v1/campaigns").json()]
    assert 101 not in remaining_ids
    assert 102 in remaining_ids


def test_get_offer_detail_and_not_found(demo_api_client: TestClient) -> None:
    """Проверяет GET /api/v1/offers/{offer_id}: успешное чтение, ошибку Keitaro и пустой ответ (404)."""
    ok_resp = demo_api_client.get("/api/v1/offers/18001")
    assert ok_resp.status_code == 200
    offer = ok_resp.json()
    assert offer["id"] == 18001
    assert offer["name"] == "18001 Oxys Cream RO"
    assert offer["country"] == ["RO"]
    assert offer["state"] == "active"

    missing_resp = demo_api_client.get("/api/v1/offers/999999")
    assert missing_resp.status_code == 502

    class EmptyOfferClient(DemoKeitaroClient):
        async def get_offer(self, offer_id: int) -> dict[str, object]:
            return {}

    async def _override_empty() -> AsyncGenerator[EmptyOfferClient]:
        yield EmptyOfferClient()

    app.dependency_overrides[get_keitaro_client] = _override_empty
    empty_resp = demo_api_client.get("/api/v1/offers/18001")
    assert empty_resp.status_code == 404

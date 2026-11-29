"""API-тесты Этапа 8: статусы кампаний/потоков, редактирование, потоки, инспектор, смена домена, уборка."""

from collections.abc import AsyncGenerator

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.demo_keitaro import DemoKeitaroClient, get_demo_keitaro_client
from app.deps import get_keitaro_client
from app.main import app
from app.models import OperationLog


@pytest.fixture()
def demo_api_client(api_client: TestClient) -> TestClient:
    """TestClient с принудительно подключённым in-memory DemoKeitaroClient."""

    async def _override_keitaro() -> AsyncGenerator[DemoKeitaroClient]:
        yield get_demo_keitaro_client()

    app.dependency_overrides[get_keitaro_client] = _override_keitaro
    return api_client


async def test_campaign_enable_disable_and_bulk_state(demo_api_client: TestClient, db_session: AsyncSession) -> None:
    """Проверяет одиночное и массовое включение/паузу кампаний с записью в журнал."""
    res_disable = demo_api_client.post("/api/v1/campaigns/101/disable")
    assert res_disable.status_code == 200
    assert res_disable.json()["state"] == "disabled"

    res_enable = demo_api_client.post("/api/v1/campaigns/101/enable")
    assert res_enable.status_code == 200
    assert res_enable.json()["state"] == "active"

    res_bulk = demo_api_client.post(
        "/api/v1/campaigns/bulk-state",
        json={"campaign_ids": [101, 102, 999999], "action": "disable"},
    )
    assert res_bulk.status_code == 200
    body = res_bulk.json()
    assert body["total"] == 3
    assert body["succeeded"] == 2
    assert body["failed"] == 1

    logs = (await db_session.scalars(select(OperationLog))).all()
    ops = {row.operation for row in logs}
    assert {"campaign.disable", "campaign.enable", "bulk.campaign.disable"}.issubset(ops)


def test_update_campaign_and_bulk_domain_swap(demo_api_client: TestClient) -> None:
    """Проверяет PUT /api/v1/campaigns/{id} и предпросмотр/применение Bulk Domain Swap."""
    bad = demo_api_client.put("/api/v1/campaigns/101", json={})
    assert bad.status_code == 422

    upd = demo_api_client.put(
        "/api/v1/campaigns/101",
        json={"name": "demo_RO_updated", "domain_id": 11, "group_id": 22},
    )
    assert upd.status_code == 200
    upd_data = upd.json()
    assert upd_data["name"] == "demo_RO_updated"
    assert upd_data["domain_id"] == 11
    assert upd_data["group_id"] == 22

    same_domain = demo_api_client.post(
        "/api/v1/campaigns/bulk-domain-swap/preview",
        json={"source_domain_id": 10, "target_domain_id": 10},
    )
    assert same_domain.status_code == 422

    preview = demo_api_client.post(
        "/api/v1/campaigns/bulk-domain-swap/preview",
        json={"source_domain_id": 10, "target_domain_id": 11},
    )
    assert preview.status_code == 200
    affected = preview.json()["affected_campaigns"]
    # Кампания #101 уже на домене 11, поэтому осталась только #102
    assert [item["campaign_id"] for item in affected] == [102]

    apply_res = demo_api_client.post(
        "/api/v1/campaigns/bulk-domain-swap/apply",
        json={"source_domain_id": 10, "target_domain_id": 11},
    )
    assert apply_res.status_code == 200
    assert apply_res.json()["succeeded"] == 1

    campaigns = demo_api_client.get("/api/v1/campaigns").json()
    cmp_102 = next(c for c in campaigns if c["id"] == 102)
    assert cmp_102["domain_id"] == 11


def test_stream_crud_enable_disable(demo_api_client: TestClient) -> None:
    """Проверяет создание, обновление, паузу, включение и удаление потоков."""
    created_geo = demo_api_client.post(
        "/api/v1/streams",
        json={
            "campaign_id": 101,
            "name": "Geo AT",
            "stream_type": "geo_redirect",
            "country_codes": ["at", "ch"],
            "redirect_url": "https://example.org/safe",
        },
    )
    assert created_geo.status_code == 201
    geo_stream = created_geo.json()
    sid = geo_stream["id"]
    assert geo_stream["filters"][0]["payload"] == ["AT", "CH"]
    assert geo_stream["action_payload"] == "https://example.org/safe"

    created_offer = demo_api_client.post(
        "/api/v1/streams",
        json={"campaign_id": 101, "name": "Extra Offers", "stream_type": "offers", "offer_id": 18003},
    )
    assert created_offer.status_code == 201
    offer_sid = created_offer.json()["id"]

    # Смена URL у landings-потока запрещена
    bad_url = demo_api_client.put(
        f"/api/v1/streams/{offer_sid}",
        json={"redirect_url": "https://google.com"},
    )
    assert bad_url.status_code == 409

    upd_geo = demo_api_client.put(
        f"/api/v1/streams/{sid}",
        json={"name": "Geo DE+AT", "country_codes": ["de", "at"], "redirect_url": "https://google.com"},
    )
    assert upd_geo.status_code == 200
    assert upd_geo.json()["name"] == "Geo DE+AT"
    assert upd_geo.json()["filters"][0]["payload"] == ["DE", "AT"]

    paused = demo_api_client.post(f"/api/v1/streams/{sid}/disable")
    assert paused.status_code == 200
    assert paused.json()["state"] == "disabled"

    resumed = demo_api_client.post(f"/api/v1/streams/{sid}/enable")
    assert resumed.status_code == 200
    assert resumed.json()["state"] == "active"

    deleted = demo_api_client.delete(f"/api/v1/streams/{sid}")
    assert deleted.status_code == 200
    assert deleted.json()["deleted"] is True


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


def test_campaigns_pagination_and_single_read_endpoints(demo_api_client: TestClient) -> None:
    """Проверяет GET /api/v1/campaigns?limit=&offset=, GET /api/v1/campaigns/{id} и GET /api/v1/streams/{id}."""
    paged = demo_api_client.get("/api/v1/campaigns?limit=1&offset=1")
    assert paged.status_code == 200
    paged_rows = paged.json()
    assert len(paged_rows) == 1
    assert paged_rows[0]["id"] == 102

    cmp_resp = demo_api_client.get("/api/v1/campaigns/101")
    assert cmp_resp.status_code == 200
    assert cmp_resp.json()["id"] == 101
    assert cmp_resp.json()["name"] == "demo_RO_nutra_split"

    stream_resp = demo_api_client.get("/api/v1/streams/1002")
    assert stream_resp.status_code == 200
    stream_data = stream_resp.json()
    assert stream_data["id"] == 1002
    assert stream_data["campaign_id"] == 101
    assert len(stream_data["offers"]) == 2

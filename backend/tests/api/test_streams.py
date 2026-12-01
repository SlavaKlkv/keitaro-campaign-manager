"""API-тесты CRUD потоков."""

from fastapi.testclient import TestClient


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
    assert upd_geo.json()["updated"] is True

    logs_after_change = demo_api_client.get(f"/api/v1/logs?operation=stream.update&resource_id={sid}&limit=20&offset=0")
    assert logs_after_change.status_code == 200
    assert len(logs_after_change.json()) == 1

    noop = demo_api_client.put(
        f"/api/v1/streams/{sid}",
        json={
            "name": "Geo DE+AT",
            "country_codes": ["DE", "AT"],
            "redirect_url": "https://google.com",
        },
    )
    assert noop.status_code == 200
    assert noop.json()["updated"] is False
    assert noop.json()["name"] == "Geo DE+AT"

    logs_after_noop = demo_api_client.get(f"/api/v1/logs?operation=stream.update&resource_id={sid}&limit=20&offset=0")
    assert logs_after_noop.status_code == 200
    assert len(logs_after_noop.json()) == 1

    paused = demo_api_client.post(f"/api/v1/streams/{sid}/disable")
    assert paused.status_code == 200
    assert paused.json()["state"] == "disabled"

    resumed = demo_api_client.post(f"/api/v1/streams/{sid}/enable")
    assert resumed.status_code == 200
    assert resumed.json()["state"] == "active"

    deleted = demo_api_client.delete(f"/api/v1/streams/{sid}")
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


def test_reorder_rejects_partial_stream_list(demo_api_client: TestClient) -> None:
    """Частичная перестановка не должна создавать одинаковые позиции потоков."""
    initial = demo_api_client.get("/api/v1/campaigns/101/streams").json()["streams"]
    response = demo_api_client.put("/api/v1/campaigns/101/streams/reorder", json={"stream_ids": [initial[0]["id"]]})
    assert response.status_code == 409
    assert demo_api_client.get("/api/v1/campaigns/101/streams").json()["streams"] == initial

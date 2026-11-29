"""API-тесты справочников (/api/v1/meta), создания кампаний и журнала операций."""

from collections.abc import AsyncGenerator, Iterator
from typing import Any

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.deps import get_keitaro_client
from app.keitaro import KeitaroError
from app.main import app
from app.models import OperationLog


class FakeKeitaroClient:
    """Поддельный клиент Keitaro для изолированных API-тестов."""

    def __init__(
        self,
        *,
        fail_second_stream: bool = False,
        fail_delete_campaign: bool = False,
        fail_update_stream: bool = False,
    ) -> None:
        self.fail_second_stream = fail_second_stream
        self.fail_delete_campaign = fail_delete_campaign
        self.fail_update_stream = fail_update_stream
        self.created_campaigns: list[dict[str, Any]] = []
        self.created_streams: list[dict[str, Any]] = []
        self.disabled_campaigns: list[int] = []
        self.deleted_campaigns: list[int] = []

    async def list_domains(self) -> list[dict[str, Any]]:
        return [
            {"id": 10, "name": "https://in.posdk.xyz/", "state": "active", "is_ssl": True},
            {"id": 11, "name": "deleted.xyz", "state": "deleted"},
        ]

    async def list_groups(self, group_type: str = "campaigns") -> list[dict[str, Any]]:
        return [
            {"id": 20, "name": "Default", "type": group_type},
            {"id": 21, "name": "FORTESTS", "type": group_type},
        ]

    async def list_traffic_sources(self) -> list[dict[str, Any]]:
        return [
            {"id": 30, "name": "Facebook", "state": "active"},
            {"id": 31, "name": "FORTESTS", "state": "active"},
        ]

    async def list_offers(self) -> list[dict[str, Any]]:
        return [
            {"id": 18001, "name": "18001 Offer Alpha", "state": "active", "country": ["AU"]},
            {"id": 18002, "name": "18002 Offer Beta", "state": "active", "country": ["RO"]},
        ]

    async def list_campaigns(self, limit: int | None = None, offset: int | None = None) -> list[dict[str, Any]]:
        return [
            {
                "id": 101,
                "name": "Existing Campaign",
                "alias": "existing-cmp",
                "state": "active",
                "domain_id": 10,
                "domain": "https://in.posdk.xyz/",
                "group_id": 21,
                "group": "FORTESTS",
                "traffic_source_id": 31,
                "type": "position",
                "cost_type": "CPC",
            }
        ]

    async def create_campaign(self, payload: dict[str, Any]) -> dict[str, Any]:
        self.created_campaigns.append(payload)
        return {"id": 777, **payload}

    async def create_stream(self, payload: dict[str, Any]) -> dict[str, Any]:
        if self.fail_second_stream and len(self.created_streams) == 1:
            raise KeitaroError("Stream creation failed", status_code=502)
        self.created_streams.append(payload)
        return {"id": 900 + len(self.created_streams), **payload}

    async def disable_campaign(self, campaign_id: int) -> dict[str, Any]:
        self.disabled_campaigns.append(campaign_id)
        return {"id": campaign_id, "state": "disabled"}

    async def delete_campaign(self, campaign_id: int) -> None:
        if self.fail_delete_campaign:
            raise KeitaroError("Delete campaign failed", status_code=500)
        self.deleted_campaigns.append(campaign_id)

    async def get_campaign(self, campaign_id: int) -> dict[str, Any] | None:
        if campaign_id == 101:
            return {"id": 101, "name": "Existing Campaign", "state": "active"}
        return None

    async def update_campaign(self, campaign_id: int, payload: dict[str, Any]) -> dict[str, Any] | None:
        if campaign_id == 101:
            return {"id": 101, **payload}
        return None

    async def list_campaign_streams(self, campaign_id: int) -> list[dict[str, Any]]:
        if campaign_id != 101:
            return []
        return [
            {
                "id": 501,
                "campaign_id": 101,
                "position": 1,
                "schema": "redirect",
                "action_payload": "https://google.com",
            },
            {
                "id": 502,
                "campaign_id": 101,
                "position": 2,
                "schema": "landings",
                "offers": [{"offer_id": 18001, "share": 100, "state": "active"}],
            },
        ]

    async def update_stream(self, stream_id: int, payload: dict[str, Any]) -> dict[str, Any]:
        if self.fail_update_stream:
            raise KeitaroError("Update stream failed", status_code=502)
        return {"id": stream_id, **payload}


@pytest.fixture()
def fake_keitaro() -> FakeKeitaroClient:
    return FakeKeitaroClient()


@pytest.fixture()
def client_with_fake_kt(
    api_client: TestClient,
    fake_keitaro: FakeKeitaroClient,
) -> Iterator[TestClient]:
    async def _override() -> AsyncGenerator[FakeKeitaroClient]:
        yield fake_keitaro

    app.dependency_overrides[get_keitaro_client] = _override
    yield api_client
    app.dependency_overrides.pop(get_keitaro_client, None)


def test_get_meta_returns_catalogs_and_defaults(client_with_fake_kt: TestClient) -> None:
    """Эндпоинт /api/v1/meta возвращает домены, группы, источники, офферы и дефолты."""
    resp = client_with_fake_kt.get("/api/v1/meta")
    assert resp.status_code == 200
    data = resp.json()
    assert len(data["domains"]) == 1
    assert data["defaults"]["domain_id"] == 10
    assert data["defaults"]["group_id"] == 21
    assert data["defaults"]["traffic_source_id"] == 31
    assert len(data["offers"]) == 2


async def test_create_campaign_creates_two_streams_and_logs_operation(
    client_with_fake_kt: TestClient,
    fake_keitaro: FakeKeitaroClient,
    db_session: AsyncSession,
) -> None:
    """POST /api/v1/campaigns создаёт кампанию с ротацией по позиции, CPC, 2 потоками и пишет лог в БД."""
    resp = client_with_fake_kt.post(
        "/api/v1/campaigns",
        json={
            "name": "Test AU Campaign",
            "country_code": "au",
            "offer_id": 18001,
            "domain_id": 10,
            "group_id": 21,
            "traffic_source_id": 31,
            "alias": "test-au-1",
        },
    )
    assert resp.status_code == 201
    body = resp.json()
    assert body["id"] == 777
    assert body["country_code"] == "AU"
    assert body["streams_created"] == 2
    assert body["tracking_url"] == "https://in.posdk.xyz/test-au-1"

    assert len(fake_keitaro.created_campaigns) == 1
    cmp_payload = fake_keitaro.created_campaigns[0]
    assert cmp_payload["type"] == "position"
    assert cmp_payload["cost_type"] == "CPC"

    assert len(fake_keitaro.created_streams) == 2
    flow1, flow2 = fake_keitaro.created_streams
    assert flow1["schema"] == "redirect"
    assert flow1["action_payload"] == "https://google.com"
    assert flow1["filters"] == [{"name": "country", "mode": "accept", "payload": ["AU"]}]
    assert flow2["schema"] == "landings"
    assert flow2["offers"] == [{"offer_id": 18001, "share": 100, "state": "active"}]

    logs = (await db_session.scalars(select(OperationLog))).all()
    assert len(logs) == 1
    assert logs[0].operation == "campaign.create"
    assert logs[0].status == "success"
    assert logs[0].resource_id == 777


def test_create_campaign_rejects_unknown_offer(client_with_fake_kt: TestClient) -> None:
    """Неизвестный offer_id возвращает 422."""
    resp = client_with_fake_kt.post(
        "/api/v1/campaigns",
        json={
            "name": "Bad Offer",
            "country_code": "DE",
            "offer_id": 999999,
            "domain_id": 10,
            "group_id": 21,
            "traffic_source_id": 31,
        },
    )
    assert resp.status_code == 422


async def test_create_campaign_deletes_campaign_on_stream_failure(
    api_client: TestClient,
    db_session: AsyncSession,
) -> None:
    """При ошибке создания второго потока кампания удаляется и пишется error-лог."""
    broken = FakeKeitaroClient(fail_second_stream=True)

    async def _override() -> AsyncGenerator[FakeKeitaroClient]:
        yield broken

    app.dependency_overrides[get_keitaro_client] = _override
    try:
        resp = api_client.post(
            "/api/v1/campaigns",
            json={
                "name": "Partial Fail",
                "country_code": "RO",
                "offer_id": 18001,
                "domain_id": 10,
                "group_id": 21,
                "traffic_source_id": 31,
            },
        )
    finally:
        app.dependency_overrides.pop(get_keitaro_client, None)

    assert resp.status_code == 502
    assert broken.deleted_campaigns == [777]
    assert broken.disabled_campaigns == []
    logs = (await db_session.scalars(select(OperationLog))).all()
    assert len(logs) == 1
    assert logs[0].status == "error"


async def test_create_campaign_falls_back_to_disable_when_delete_fails(
    api_client: TestClient,
    db_session: AsyncSession,
) -> None:
    """Если при откате не удалось удалить кампанию, выполняется fallback-отключение."""
    broken = FakeKeitaroClient(fail_second_stream=True, fail_delete_campaign=True)

    async def _override() -> AsyncGenerator[FakeKeitaroClient]:
        yield broken

    app.dependency_overrides[get_keitaro_client] = _override
    try:
        resp = api_client.post(
            "/api/v1/campaigns",
            json={
                "name": "Partial Fail Fallback",
                "country_code": "RO",
                "offer_id": 18001,
                "domain_id": 10,
                "group_id": 21,
                "traffic_source_id": 31,
            },
        )
    finally:
        app.dependency_overrides.pop(get_keitaro_client, None)

    assert resp.status_code == 502
    assert broken.deleted_campaigns == []
    assert broken.disabled_campaigns == [777]
    logs = (await db_session.scalars(select(OperationLog))).all()
    assert len(logs) == 1
    assert logs[0].status == "error"


@pytest.mark.parametrize(
    ("field", "bad_value"),
    [
        ("domain_id", 9999),
        ("group_id", 9999),
        ("traffic_source_id", 9999),
        ("offer_id", 9999),
    ],
)
def test_create_campaign_rejects_unknown_catalog_refs(
    client_with_fake_kt: TestClient,
    field: str,
    bad_value: int,
) -> None:
    """Неизвестный domain/group/traffic_source/offer возвращает 422."""
    payload: dict[str, Any] = {
        "name": "Bad Ref",
        "country_code": "DE",
        "offer_id": 18001,
        "domain_id": 10,
        "group_id": 21,
        "traffic_source_id": 31,
    }
    payload[field] = bad_value
    resp = client_with_fake_kt.post("/api/v1/campaigns", json=payload)
    assert resp.status_code == 422


async def test_campaign_not_found_and_stream_validation_errors(
    api_client: TestClient,
    db_session: AsyncSession,
) -> None:
    """Проверяет 404/409/422 для отсутствующих кампаний и потоков и ошибку reorder."""
    broken = FakeKeitaroClient(fail_update_stream=True)

    async def _override() -> AsyncGenerator[FakeKeitaroClient]:
        yield broken

    app.dependency_overrides[get_keitaro_client] = _override
    try:
        assert api_client.get("/api/v1/campaigns/999").status_code == 404
        assert api_client.get("/api/v1/campaigns/999/streams").status_code == 404
        assert api_client.put("/api/v1/campaigns/999", json={"name": "X"}).status_code == 404

        assert (
            api_client.put(
                "/api/v1/campaigns/101/streams/999/offers",
                json={"offers": [{"offer_id": 18001, "share": 100, "state": "active"}]},
            ).status_code
            == 404
        )
        assert (
            api_client.put(
                "/api/v1/campaigns/101/streams/501/offers",
                json={"offers": [{"offer_id": 18001, "share": 100, "state": "active"}]},
            ).status_code
            == 409
        )
        assert (
            api_client.put(
                "/api/v1/campaigns/101/streams/502/offers",
                json={"offers": [{"offer_id": 99999, "share": 100, "state": "active"}]},
            ).status_code
            == 422
        )

        missing_reorder = api_client.put(
            "/api/v1/campaigns/101/streams/reorder",
            json={"stream_ids": [501, 999]},
        )
        assert missing_reorder.status_code == 404

        reorder_err = api_client.put("/api/v1/campaigns/101/streams/reorder", json={"stream_ids": [502, 501]})
        assert reorder_err.status_code == 502
    finally:
        app.dependency_overrides.pop(get_keitaro_client, None)

    logs = (await db_session.scalars(select(OperationLog))).all()
    assert len(logs) == 1
    assert logs[0].operation == "stream.reorder"
    assert logs[0].status == "error"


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

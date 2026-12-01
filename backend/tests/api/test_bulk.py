"""API-тесты массовых операций (Этап 8): Bulk Create, Clone to GEOs, Bulk Offer Replace."""

from collections.abc import AsyncGenerator
from copy import deepcopy
import json
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.deps import get_keitaro_client
from app.main import app
from app.models import OperationLog


class FakeBulkKeitaro:
    """In-memory фейк Keitaro для проверки массовых операций."""

    def __init__(self) -> None:
        self.base_url = "https://keitaro.example.com"
        self._next_cid = 200
        self._next_sid = 600
        self.campaigns: dict[int, dict[str, Any]] = {
            101: {
                "id": 101,
                "name": "Base_RO",
                "alias": "base-ro",
                "state": "active",
                "domain_id": 10,
                "domain": "https://d1.example.com",
                "group_id": 21,
                "traffic_source_id": 31,
                "type": "position",
                "cost_type": "CPC",
            },
            102: {
                "id": 102,
                "name": "Split_DE",
                "alias": "split-de",
                "state": "active",
                "domain_id": 10,
                "domain": "https://d1.example.com",
                "group_id": 21,
                "traffic_source_id": 31,
                "type": "position",
                "cost_type": "CPC",
            },
        }
        self.streams: dict[int, dict[str, Any]] = {
            501: {
                "id": 501,
                "campaign_id": 101,
                "name": "Geo RO",
                "type": "regular",
                "position": 1,
                "schema": "redirect",
                "action_type": "http",
                "action_payload": "https://google.com",
                "state": "active",
                "filters": [{"name": "country", "mode": "accept", "payload": ["RO"]}],
                "offers": [],
            },
            502: {
                "id": 502,
                "campaign_id": 101,
                "name": "Офферы",
                "type": "default",
                "position": 2,
                "schema": "landings",
                "action_type": "do_nothing",
                "state": "active",
                "filters": [],
                "offers": [
                    {"offer_id": 18001, "share": 60, "state": "active"},
                    {"offer_id": 18002, "share": 40, "state": "active"},
                ],
            },
            503: {
                "id": 503,
                "campaign_id": 102,
                "name": "Офферы DE",
                "type": "default",
                "position": 1,
                "schema": "landings",
                "action_type": "do_nothing",
                "state": "active",
                "filters": [],
                "offers": [
                    {"offer_id": 18001, "share": 100, "state": "active"},
                ],
            },
        }

    async def list_domains(self) -> list[dict[str, Any]]:
        return [{"id": 10, "name": "https://d1.example.com", "state": "active"}]

    async def list_groups(self, group_type: str = "campaigns") -> list[dict[str, Any]]:
        return [{"id": 21, "name": "FORTESTS", "type": group_type}]

    async def list_traffic_sources(self) -> list[dict[str, Any]]:
        return [{"id": 31, "name": "FORTESTS", "state": "active"}]

    async def list_offers(self) -> list[dict[str, Any]]:
        return [
            {"id": 18001, "name": "Offer 18001", "state": "active"},
            {"id": 18002, "name": "Offer 18002", "state": "active"},
            {"id": 18003, "name": "Offer 18003", "state": "active"},
        ]

    async def list_campaigns(self, limit: int | None = None, offset: int | None = None) -> list[dict[str, Any]]:
        return [deepcopy(c) for c in self.campaigns.values()]

    async def get_campaign(self, campaign_id: int) -> dict[str, Any]:
        return deepcopy(self.campaigns[campaign_id])

    async def create_campaign(self, payload: dict[str, Any]) -> dict[str, Any]:
        cid = self._next_cid
        self._next_cid += 1
        rec = {"id": cid, **deepcopy(payload)}
        self.campaigns[cid] = rec
        return deepcopy(rec)

    async def list_campaign_streams(self, campaign_id: int) -> list[dict[str, Any]]:
        return [deepcopy(s) for s in self.streams.values() if s["campaign_id"] == campaign_id]

    async def create_stream(self, payload: dict[str, Any]) -> dict[str, Any]:
        sid = self._next_sid
        self._next_sid += 1
        rec = {"id": sid, **deepcopy(payload)}
        self.streams[sid] = rec
        return deepcopy(rec)

    async def update_stream(self, stream_id: int, payload: dict[str, Any]) -> dict[str, Any]:
        self.streams[stream_id].update(deepcopy(payload))
        return deepcopy(self.streams[stream_id])


async def test_bulk_create_handles_valid_and_invalid_rows_independently(
    api_client: TestClient,
    db_session: AsyncSession,
) -> None:
    """POST /api/v1/campaigns/bulk создаёт валидные строки и фиксирует ошибки по невалидным."""
    fake = FakeBulkKeitaro()

    async def _override() -> AsyncGenerator[FakeBulkKeitaro]:
        yield fake

    app.dependency_overrides[get_keitaro_client] = _override
    try:
        resp = api_client.post(
            "/api/v1/campaigns/bulk",
            json={
                "domain_id": 10,
                "group_id": 21,
                "traffic_source_id": 31,
                "items": [
                    {"name": "Camp DE", "country_code": "de", "offer_id": 18001},
                    {"name": "Camp Bad", "country_code": "FR", "offer_id": 999999},
                    {"name": "Camp ES", "country_code": "es", "offer_id": 18003},
                ],
            },
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 3
        assert data["succeeded"] == 2
        assert data["failed"] == 1
        assert data["results"][0]["status"] == "success"
        assert data["results"][0]["campaign_id"] == 200
        assert data["results"][1]["status"] == "error"
        assert data["results"][2]["status"] == "success"

        logs = (await db_session.scalars(select(OperationLog))).all()
        assert len(logs) == 3
    finally:
        app.dependency_overrides.pop(get_keitaro_client, None)


def test_clone_campaign_to_geos_replaces_country_filter_and_copies_offers(
    api_client: TestClient,
) -> None:
    """POST /api/v1/campaigns/{id}/clone-geos клонирует кампанию, заменяя GEO в Flow 1."""
    fake = FakeBulkKeitaro()

    async def _override() -> AsyncGenerator[FakeBulkKeitaro]:
        yield fake

    app.dependency_overrides[get_keitaro_client] = _override
    try:
        resp = api_client.post(
            "/api/v1/campaigns/101/clone-geos",
            json={"country_codes": ["de", "fr", "DE"]},
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 2
        assert data["succeeded"] == 2
        assert [r["country_code"] for r in data["results"]] == ["DE", "FR"]
        assert data["results"][0]["name"] == "Base_RO_DE"

        de_cid = data["results"][0]["campaign_id"]
        de_streams = [s for s in fake.streams.values() if s["campaign_id"] == de_cid]
        assert len(de_streams) == 2
        assert de_streams[0]["filters"] == [{"name": "country", "mode": "accept", "payload": ["DE"]}]
        assert de_streams[1]["offers"] == [
            {"offer_id": 18001, "share": 60, "state": "active"},
            {"offer_id": 18002, "share": 40, "state": "active"},
        ]
    finally:
        app.dependency_overrides.pop(get_keitaro_client, None)


async def test_bulk_offer_replace_preview_and_apply_for_replace_and_disable(
    api_client: TestClient,
    db_session: AsyncSession,
) -> None:
    """Предпросмотр и применение замены/отключения оффера пересчитывают доли до 100% и пишут журнал."""
    fake = FakeBulkKeitaro()

    async def _override() -> AsyncGenerator[FakeBulkKeitaro]:
        yield fake

    app.dependency_overrides[get_keitaro_client] = _override
    try:
        # 1) Отключение 18001: поток 502 пересчитывается (18002 -> 100%), а поток 503 пропускается
        preview_disable = api_client.post(
            "/api/v1/campaigns/bulk-offer-replace/preview",
            json={"source_offer_id": 18001, "target_offer_id": None},
        )
        assert preview_disable.status_code == 200
        pd = preview_disable.json()
        assert len(pd["affected_streams"]) == 1
        assert pd["affected_streams"][0]["stream_id"] == 502
        assert pd["affected_streams"][0]["after"] == [
            {"offer_id": 18002, "name": "Offer 18002", "share": 100, "state": "active"}
        ]
        assert len(pd["skipped_streams"]) == 1
        assert pd["skipped_streams"][0]["stream_id"] == 503

        # 2) Замена 18001 -> 18003 затрагивает оба потока (502 и 503)
        apply_replace = api_client.post(
            "/api/v1/campaigns/bulk-offer-replace/apply",
            json={"source_offer_id": 18001, "target_offer_id": 18003},
        )
        assert apply_replace.status_code == 200
        ar = apply_replace.json()
        assert ar["succeeded"] == 2
        assert ar["failed"] == 0

        assert fake.streams[502]["offers"] == [
            {"offer_id": 18003, "share": 60, "state": "active"},
            {"offer_id": 18002, "share": 40, "state": "active"},
        ]
        assert fake.streams[503]["offers"] == [
            {"offer_id": 18003, "share": 100, "state": "active"},
        ]

        logs = (await db_session.scalars(select(OperationLog))).all()
        assert len(logs) == 2
        assert all(log.operation == "bulk.offer.replace" for log in logs)
    finally:
        app.dependency_overrides.pop(get_keitaro_client, None)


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
    same_msgs = [item["msg"] for item in same_domain.json()["detail"] if isinstance(item, dict) and "msg" in item]
    assert same_msgs == ["Целевой домен должен отличаться от исходного"]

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

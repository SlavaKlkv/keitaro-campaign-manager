"""Конфликты устаревших черновиков и обязательность версии при записи."""

from collections.abc import AsyncGenerator

from fastapi.testclient import TestClient
import pytest

from app.demo_keitaro import DemoKeitaroClient, get_demo_keitaro_client
from app.deps import get_keitaro_client
from app.main import app


@pytest.fixture()
def versioned_demo(api_client: TestClient) -> TestClient:
    async def override() -> AsyncGenerator[DemoKeitaroClient]:
        yield get_demo_keitaro_client()

    app.dependency_overrides[get_keitaro_client] = override
    return api_client


def test_second_operator_cannot_overwrite_first(versioned_demo: TestClient) -> None:
    baseline = versioned_demo.get("/api/v1/campaigns/101/streams").json()["revision"]
    path = "/api/v1/campaigns/101/streams/1002/offers"
    first = {"offers": [{"offer_id": 18001, "share": 75}, {"offer_id": 18002, "share": 25}]}
    second = {"offers": [{"offer_id": 18001, "share": 20}, {"offer_id": 18002, "share": 80}]}
    saved = versioned_demo.put(path, json=first, headers={"If-Match": baseline})
    assert saved.status_code == 200
    assert saved.json()["revision"] != baseline
    rejected = versioned_demo.put(path, json=second, headers={"If-Match": baseline})
    assert rejected.status_code == 409
    assert rejected.json()["code"] == "campaign_version_conflict"
    current = versioned_demo.get("/api/v1/campaigns/101/streams").json()
    offers = next(s["offers"] for s in current["streams"] if s["id"] == 1002)
    assert [o["share"] for o in offers] == [75, 25]
    assert versioned_demo.put(path, json=second, headers={"If-Match": current["revision"]}).status_code == 200


def test_unconditional_writes_are_rejected(versioned_demo: TestClient) -> None:
    response = versioned_demo.put("/api/v1/campaigns/101", json={"name": "unconditional"}, headers={"If-Match": ""})
    assert response.status_code == 428
    assert response.json()["code"] == "campaign_version_required"
    assert versioned_demo.get("/api/v1/campaigns/101").json()["name"] != "unconditional"


def test_bulk_preview_cannot_overwrite_changed_campaign(versioned_demo: TestClient) -> None:
    request = {"source_offer_id": 18001, "target_offer_id": 18003}
    preview = versioned_demo.post("/api/v1/campaigns/bulk-offer-replace/preview", json=request).json()
    assert preview["versions"]
    assert versioned_demo.put("/api/v1/campaigns/101", json={"name": "changed elsewhere"}).status_code == 200
    response = versioned_demo.post(
        "/api/v1/campaigns/bulk-offer-replace/apply", json={**request, "expected_versions": preview["versions"]}
    )
    assert response.status_code == 409
    current = versioned_demo.get("/api/v1/campaigns/101/streams").json()
    assert current["campaign"]["name"] == "changed elsewhere"
    assert next(s for s in current["streams"] if s["id"] == 1002)["offers"][0]["offer_id"] == 18001


def test_scope_change_rejected_before_any_bulk_write(versioned_demo: TestClient) -> None:
    request = {"source_domain_id": 10, "target_domain_id": 11}
    preview = versioned_demo.post("/api/v1/campaigns/bulk-domain-swap/preview", json=request).json()
    assert preview["versions"]
    # Убираем одну обязательную версию: сервер обязан отклонить весь план до первой записи.
    incomplete = dict(preview["versions"])
    incomplete.pop(next(iter(incomplete)))
    response = versioned_demo.post(
        "/api/v1/campaigns/bulk-domain-swap/apply", json={**request, "expected_versions": incomplete}
    )
    assert response.status_code in (409, 428)
    assert versioned_demo.get("/api/v1/campaigns/101").json()["domain_id"] == 10


def test_preview_versions_use_full_cards_not_list_summaries(api_client: TestClient) -> None:
    from typing import Any

    class SummaryTracker(DemoKeitaroClient):
        async def list_campaigns(self, limit: int | None = None, offset: int | None = None) -> Any:
            rows = await super().list_campaigns(limit=limit, offset=offset)
            return [{k: v for k, v in row.items() if k != "cost_type"} for row in rows]

    tracker = SummaryTracker()

    async def override() -> AsyncGenerator[SummaryTracker]:
        yield tracker

    app.dependency_overrides[get_keitaro_client] = override
    request = {"source_domain_id": 10, "target_domain_id": 11}
    preview = api_client.post("/api/v1/campaigns/bulk-domain-swap/preview", json=request)
    assert preview.status_code == 200
    response = api_client.post(
        "/api/v1/campaigns/bulk-domain-swap/apply",
        json={**request, "expected_versions": preview.json()["versions"]},
    )
    assert response.status_code == 200
    assert response.json()["failed"] == 0

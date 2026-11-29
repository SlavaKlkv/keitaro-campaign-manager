"""API-тесты шаблонов кампаний и пресетов сплита."""

from fastapi.testclient import TestClient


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

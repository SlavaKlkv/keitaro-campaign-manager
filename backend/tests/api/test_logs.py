"""API-тесты журнала операций: фильтры, пагинация, экспорт и X-Actor."""

import json

from fastapi.testclient import TestClient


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

    actors = demo_api_client.get("/api/v1/logs/actors")
    assert actors.status_code == 200
    names = actors.json()
    assert names == ["bob", "alice"]

    operations = demo_api_client.get("/api/v1/logs/operations")
    assert operations.status_code == 200
    op_names = operations.json()
    assert "campaign.enable" in op_names
    assert "campaign.disable" in op_names
    # Свежие операции (enable/disable) идут раньше старых из фикстур.
    assert op_names.index("campaign.enable") < op_names.index("campaign.disable")

    # Частичное совпадение по ID ресурса: «10» находит кампанию #101.
    partial_id = demo_api_client.get("/api/v1/logs?resource_id=10&limit=20&offset=0")
    assert partial_id.status_code == 200
    partial_rows = partial_id.json()
    assert len(partial_rows) >= 2
    assert all(str(row["resource_id"]).find("10") >= 0 for row in partial_rows)

    exact_id = demo_api_client.get("/api/v1/logs?resource_id=101&limit=20&offset=0")
    assert exact_id.status_code == 200
    assert exact_id.headers.get("X-Total-Count") == "2"
    assert {row["resource_id"] for row in exact_id.json()} == {101}

    # Нецифровой fragment игнорируется (фильтр не применяется).
    ignored = demo_api_client.get("/api/v1/logs?resource_id=abc&limit=1&offset=0")
    assert ignored.status_code == 200
    assert ignored.headers.get("X-Total-Count") is not None
    assert int(ignored.headers["X-Total-Count"]) >= 2

"""Регрессии изоляции журнала и шаблонов между трекерами."""

from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import log_operation
from app.profiles import current_profile_id


async def test_logs_and_exports_are_scoped_to_profile(api_client: TestClient, db_session: AsyncSession) -> None:
    """Совпадающие ID ресурсов разных трекеров не смешивают историю и снимки отката."""
    for profile in ("default", "other"):
        token = current_profile_id.set(profile)
        try:
            await log_operation(
                db_session,
                operation="stream.offers.update",
                resource_type="stream",
                resource_id=1,
                summary=profile,
                details={"before": [{"offer_id": 1, "share": 100}]},
            )
        finally:
            current_profile_id.reset(token)
    for profile in ("default", "other"):
        headers = {"X-Keitaro-Profile": profile}
        response = api_client.get("/api/v1/logs", headers=headers)
        assert response.headers["X-Total-Count"] == "1"
        assert [row["summary"] for row in response.json()] == [profile]
        exported = api_client.get("/api/v1/logs/export?format=json", headers=headers)
        assert [row["summary"] for row in exported.json()] == [profile]


def test_templates_cannot_be_read_or_deleted_across_profiles(api_client: TestClient) -> None:
    """Пресет с ID офферов другого трекера недоступен в активном профиле."""
    template = api_client.post("/api/v1/templates", json={"name": "Split", "kind": "split", "payload": {}})
    assert template.status_code == 201
    headers = {"X-Keitaro-Profile": "other"}
    assert api_client.get("/api/v1/templates", headers=headers).json() == []
    assert api_client.delete(f"/api/v1/templates/{template.json()['id']}", headers=headers).status_code == 404
    assert len(api_client.get("/api/v1/templates").json()) == 1

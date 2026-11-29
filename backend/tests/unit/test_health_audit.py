"""Unit-тесты audit_campaign_streams."""

from app.health_audit import audit_campaign_streams


def test_audit_campaign_streams_detects_all_issue_types() -> None:
    """Аудит выявляет пустые потоки, архивные/удалённые офферы, дубли и сумму != 100%."""
    catalog = {
        1: {"id": 1, "state": "active"},
        2: {"id": 2, "state": "archived"},
    }

    empty_health = audit_campaign_streams(
        [{"id": 10, "name": "Empty", "schema": "landings", "state": "active", "offers": []}],
        catalog,
    )
    assert empty_health.status == "error"
    assert [i.code for i in empty_health.issues] == ["no_active_offers"]

    bad_health = audit_campaign_streams(
        [
            {
                "id": 11,
                "name": "Broken",
                "schema": "landings",
                "state": "active",
                "offers": [
                    {"offer_id": 1, "share": 30, "state": "active"},
                    {"offer_id": 1, "share": 30, "state": "active"},
                    {"offer_id": 2, "share": 20, "state": "active"},
                    {"offer_id": 999, "share": 10, "state": "active"},
                ],
            }
        ],
        catalog,
    )
    assert bad_health.status == "error"
    codes = {i.code for i in bad_health.issues}
    assert codes == {"archived_or_deleted_offer", "duplicate_offers", "invalid_share_sum"}

    redirect_health = audit_campaign_streams(
        [{"id": 12, "name": "Geo", "schema": "redirect", "state": "active", "action_payload": ""}],
        catalog,
    )
    assert redirect_health.status == "error"
    assert [i.code for i in redirect_health.issues] == ["redirect_missing_url"]

    zero_share_health = audit_campaign_streams(
        [
            {
                "id": 13,
                "name": "Zero",
                "schema": "landings",
                "state": "active",
                "offers": [
                    {"offer_id": 1, "share": 100, "state": "active"},
                    {"offer_id": 1, "share": 0, "state": "active"},
                ],
            }
        ],
        catalog,
    )
    assert any(i.code == "zero_share_active_offer" and i.severity == "warning" for i in zero_share_health.issues)

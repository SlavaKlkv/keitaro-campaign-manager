"""Семантические версии конфигурации не зависят от счётчиков и служебных дат."""

from copy import deepcopy
from typing import Any

from app.concurrency import configuration_version


def test_version_covers_filter_name_shares_landings_and_campaign_settings() -> None:
    campaign = {"id": 1, "name": "A", "domain_id": 10}
    streams: list[dict[str, Any]] = [
        {
            "id": 2,
            "filters": [{"name": "country", "mode": "accept", "payload": ["DE"]}],
            "offers": [{"offer_id": 3, "share": 100}],
            "landings": [{"landing_id": 4, "share": 100}],
        }
    ]
    baseline = configuration_version(campaign, streams)
    changed = deepcopy(streams)
    changed[0]["filters"][0]["name"] = "device"
    assert configuration_version(campaign, changed) != baseline
    changed = deepcopy(streams)
    changed[0]["offers"][0]["share"] = 90
    assert configuration_version(campaign, changed) != baseline
    assert configuration_version({**campaign, "domain_id": 11}, streams) != baseline
    changed = deepcopy(streams)
    changed[0]["landings"][0]["landing_id"] = 9
    assert configuration_version(campaign, changed) != baseline
    assert configuration_version({**campaign, "updated_at": "later", "clicks": 42}, streams) == baseline

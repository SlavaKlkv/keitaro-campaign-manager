"""API-клиент сценариев: перед записью явно загружает свежие версии, как редактор."""

from typing import Any

from fastapi.testclient import TestClient


class VersionedTestClient(TestClient):
    """Старые функциональные сценарии выполняются с актуальным baseline; конфликты тестируются отдельно."""

    def request(self, method: str, url: Any, **kwargs: Any) -> Any:
        headers = dict(kwargs.get("headers") or {})
        payload = kwargs.get("json")
        path = str(url)
        if (
            method.upper() in {"PUT", "POST", "DELETE"}
            and "/api/v1/" in path
            and any(part in path for part in ("/campaigns", "/streams"))
            and not path.endswith(("/preview", "/diff", "/health/notify"))
            and "If-Match" not in headers
            and not (isinstance(payload, dict) and "expected_versions" in payload)
        ):
            ids: list[int] = []
            parts = path.rstrip("/").split("/")
            if "/campaigns/" in path and parts[parts.index("campaigns") + 1].isdigit():
                ids = [int(parts[parts.index("campaigns") + 1])]
            elif "/streams/" in path and parts[parts.index("streams") + 1].isdigit():
                stream = self.get(path.split("/enable")[0].split("/disable")[0], headers=headers)
                if stream.status_code == 200:
                    ids = [int(stream.json()["campaign_id"])]
            elif isinstance(payload, dict) and payload.get("campaign_id"):
                ids = [payload["campaign_id"]]
            elif isinstance(payload, dict) and path != "/api/v1/campaigns/bulk":
                ids = list(payload.get("campaign_ids") or payload.get("target_campaign_ids") or [])
                if payload.get("reference_campaign_id"):
                    ids.append(payload["reference_campaign_id"])
                if not ids and ("bulk-" in path or "/diff/align" in path):
                    response = self.get("/api/v1/campaigns", headers=headers)
                    if response.status_code == 200:
                        ids = [row["id"] for row in response.json()]
            versions: dict[int, str] = {}
            for cid in ids:
                response = self.get(f"/api/v1/campaigns/{cid}/streams", headers=headers)
                if response.status_code == 200 and response.json().get("revision"):
                    versions[cid] = response.json()["revision"]
            if len(ids) == 1 and versions:
                headers["If-Match"] = versions[ids[0]]
                kwargs["headers"] = headers
            elif isinstance(payload, dict):
                kwargs["json"] = {**payload, "expected_versions": versions}
        return super().request(method, url, **kwargs)

"""API-тесты проброса ошибок Keitaro: недоступность апстрима не должна давать 500."""

from collections.abc import AsyncGenerator, Generator
from typing import Any

from fastapi.testclient import TestClient
import pytest

from app.deps import get_keitaro_client
from app.keitaro import KeitaroError
from app.main import app


class FailingKeitaroClient:
    """Клиент, у которого любой вызов Keitaro API завершается ошибкой апстрима."""

    def __init__(self, status_code: int) -> None:
        self.status_code = status_code

    def __getattr__(self, name: str) -> Any:
        async def _fail(*_args: object, **_kwargs: object) -> Any:
            raise KeitaroError(f"Keitaro недоступен ({name})", status_code=self.status_code)

        return _fail


@pytest.fixture(params=[502, 504, 401])
def failing_client(request: pytest.FixtureRequest, api_client: TestClient) -> Generator[tuple[TestClient, int]]:
    status_code = int(request.param)

    async def _override() -> AsyncGenerator[FailingKeitaroClient]:
        yield FailingKeitaroClient(status_code)

    app.dependency_overrides[get_keitaro_client] = _override
    try:
        yield api_client, status_code
    finally:
        app.dependency_overrides.pop(get_keitaro_client, None)


@pytest.mark.parametrize(
    ("method", "url", "body"),
    [
        ("get", "/api/v1/campaigns", None),
        ("get", "/api/v1/campaigns/55", None),
        ("get", "/api/v1/campaigns/55/streams", None),
        ("post", "/api/v1/campaigns/55/enable", None),
        ("post", "/api/v1/campaigns/55/disable", None),
        ("delete", "/api/v1/campaigns/55", None),
        ("get", "/api/v1/streams/501", None),
        ("post", "/api/v1/streams/501/enable", None),
        ("post", "/api/v1/streams/501/disable", None),
        ("delete", "/api/v1/streams/501", None),
        ("get", "/api/v1/offers/18001", None),
        ("get", "/api/v1/offers/18001/usage", None),
    ],
)
def test_keitaro_errors_are_propagated_with_upstream_status(
    failing_client: tuple[TestClient, int],
    method: str,
    url: str,
    body: dict[str, Any] | None,
) -> None:
    client, expected_status = failing_client
    resp = client.request(method.upper(), url, json=body)
    assert resp.status_code == expected_status, resp.text
    assert "Keitaro" in resp.json()["detail"]

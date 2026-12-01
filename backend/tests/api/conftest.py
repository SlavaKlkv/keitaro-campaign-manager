"""Общие API-фикстуры слоя tests/api."""

from collections.abc import AsyncGenerator

from fastapi.testclient import TestClient
import pytest

from app.demo_keitaro import DemoKeitaroClient, get_demo_keitaro_client
from app.deps import get_keitaro_client
from app.main import app


@pytest.fixture()
def demo_api_client(api_client: TestClient) -> TestClient:
    """TestClient с принудительно подключённым in-memory DemoKeitaroClient."""

    async def _override_keitaro() -> AsyncGenerator[DemoKeitaroClient]:
        yield get_demo_keitaro_client()

    app.dependency_overrides[get_keitaro_client] = _override_keitaro
    return api_client

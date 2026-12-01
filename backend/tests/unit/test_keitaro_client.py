"""Unit-тесты клиента Keitaro Admin API с использованием httpx.MockTransport."""

import json

import httpx
from pydantic import SecretStr
import pytest

from app.config import Settings
from app.keitaro import KeitaroClient, KeitaroError, humanize_keitaro_error_detail


def _make_settings(base_url: str = "https://keitaro.example.com/admin") -> Settings:
    return Settings(
        keitaro_base_url=base_url,
        keitaro_api_key=SecretStr("secret-test-key"),
        keitaro_timeout_seconds=5.0,
        _env_file=None,  # type: ignore[call-arg]
    )


async def test_client_sends_api_key_and_hits_all_endpoints() -> None:
    """Проверяет маршруты, методы, параметры и заголовок Api-Key для всех операций клиента."""
    recorded: list[tuple[str, str, str | None, dict | None]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode()) if request.content else None
        recorded.append(
            (
                request.method,
                request.url.path + (f"?{request.url.query.decode()}" if request.url.query else ""),
                request.headers.get("Api-Key"),
                body,
            )
        )
        return httpx.Response(200, json={"ok": True, "path": request.url.path})

    async with KeitaroClient(_make_settings(), transport=httpx.MockTransport(handler)) as client:
        await client.list_campaigns(limit=20, offset=10)
        await client.get_campaign(5)
        await client.create_campaign({"name": "Camp"})
        await client.update_campaign(5, {"name": "Camp 2"})
        await client.enable_campaign(5)
        await client.disable_campaign(5)
        await client.delete_campaign(5)
        await client.list_campaign_streams(5)
        await client.create_stream({"campaign_id": 5})
        await client.get_stream(12)
        await client.update_stream(12, {"offers": []})
        await client.enable_stream(12)
        await client.disable_stream(12)
        await client.delete_stream(12)
        await client.list_offers()
        await client.get_offer(18001)
        await client.list_groups("campaigns")
        await client.list_domains()
        await client.list_traffic_sources()

    assert all(api_key == "secret-test-key" for _, _, api_key, _ in recorded)
    assert [(m, p) for m, p, _, _ in recorded] == [
        ("GET", "/admin_api/v1/campaigns?limit=20&offset=10"),
        ("GET", "/admin_api/v1/campaigns/5"),
        ("POST", "/admin_api/v1/campaigns"),
        ("PUT", "/admin_api/v1/campaigns/5"),
        ("POST", "/admin_api/v1/campaigns/5/enable"),
        ("POST", "/admin_api/v1/campaigns/5/disable"),
        ("DELETE", "/admin_api/v1/campaigns/5"),
        ("GET", "/admin_api/v1/campaigns/5/streams"),
        ("POST", "/admin_api/v1/streams"),
        ("GET", "/admin_api/v1/streams/12"),
        ("PUT", "/admin_api/v1/streams/12"),
        ("POST", "/admin_api/v1/streams/12/enable"),
        ("POST", "/admin_api/v1/streams/12/disable"),
        ("DELETE", "/admin_api/v1/streams/12"),
        ("GET", "/admin_api/v1/offers"),
        ("GET", "/admin_api/v1/offers/18001"),
        ("GET", "/admin_api/v1/groups?type=campaigns"),
        ("GET", "/admin_api/v1/domains"),
        ("GET", "/admin_api/v1/traffic_sources"),
    ]


@pytest.mark.parametrize("status_code", [401, 403])
async def test_client_maps_auth_errors(status_code: int) -> None:
    """Коды 401/403 преобразуются в KeitaroError с 502 и upstream_status."""
    transport = httpx.MockTransport(lambda _: httpx.Response(status_code, json={"message": "Unauthorized"}))
    async with KeitaroClient(_make_settings(), transport=transport) as client:
        with pytest.raises(KeitaroError) as exc_info:
            await client.list_offers()
    assert exc_info.value.status_code == 502
    assert exc_info.value.upstream_status == status_code


async def test_client_extracts_upstream_error_message() -> None:
    """HTTP 422/500 из Keitaro отдаёт понятное сообщение без кода статуса API."""
    transport = httpx.MockTransport(lambda _: httpx.Response(422, json={"message": "Invalid offer_id"}))
    async with KeitaroClient(_make_settings(), transport=transport) as client:
        with pytest.raises(KeitaroError) as exc_info:
            await client.update_stream(10, {"offers": []})
    assert exc_info.value.status_code == 502
    assert exc_info.value.upstream_status == 422
    assert "Invalid offer_id" in exc_info.value.message
    assert "422" not in exc_info.value.message
    assert "Keitaro API вернул" not in exc_info.value.message


@pytest.mark.parametrize(
    ("detail", "expected"),
    [
        (
            "alias 'test-kulikov-cmpn' is already taken",
            "Алиас «test-kulikov-cmpn» уже занят. Укажите другой.",
        ),
        (
            'alias "cmp-ab12" is already taken',
            "Алиас «cmp-ab12» уже занят. Укажите другой.",
        ),
        (
            "name 'Camp 1' is already taken",
            "Название «Camp 1» уже занято. Укажите другое.",
        ),
        (
            "Invalid offer_id",
            "Не удалось выполнить операцию в Keitaro: Invalid offer_id",
        ),
        ("HTTP 406", "Не удалось выполнить операцию в Keitaro"),
        ("", "Не удалось выполнить операцию в Keitaro"),
    ],
)
def test_humanize_keitaro_error_detail(detail: str, expected: str) -> None:
    """Известные ответы Keitaro превращаются в понятный русский текст для UI."""
    assert humanize_keitaro_error_detail(detail) == expected


async def test_client_humanizes_alias_already_taken() -> None:
    """Конфликт алиаса (406) показывается без технического префикса API."""
    transport = httpx.MockTransport(
        lambda _: httpx.Response(406, json={"message": "alias 'test-kulikov-cmpn' is already taken"})
    )
    async with KeitaroClient(_make_settings(), transport=transport) as client:
        with pytest.raises(KeitaroError) as exc_info:
            await client.create_campaign({"name": "test_kulikov_cmpn", "alias": "test-kulikov-cmpn"})
    assert exc_info.value.upstream_status == 406
    assert exc_info.value.message == "Алиас «test-kulikov-cmpn» уже занят. Укажите другой."


async def test_client_handles_timeout() -> None:
    """Таймаут GET сразу даёт KeitaroError 504 без ретраев."""

    attempts = 0

    def timeout_handler(request: httpx.Request) -> httpx.Response:
        nonlocal attempts
        attempts += 1
        raise httpx.ReadTimeout("timed out", request=request)

    async with KeitaroClient(_make_settings(), transport=httpx.MockTransport(timeout_handler), max_retries=2) as client:
        with pytest.raises(KeitaroError) as exc_info:
            await client.list_campaigns()
    assert attempts == 1
    assert exc_info.value.status_code == 504
    assert exc_info.value.code == "keitaro_timeout"


async def test_client_does_not_retry_idempotent_get_on_timeout() -> None:
    """Повтор GET после ReadTimeout запрещён — иначе слабый стенд добивается thrashing."""
    attempts = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal attempts
        attempts += 1
        raise httpx.ReadTimeout("timed out", request=request)

    async with KeitaroClient(
        _make_settings(), transport=httpx.MockTransport(handler), max_retries=2, retry_backoff_seconds=0.0
    ) as client:
        with pytest.raises(KeitaroError) as exc_info:
            await client.list_campaigns()

    assert attempts == 1
    assert exc_info.value.status_code == 504


async def test_client_does_not_retry_post_on_timeout() -> None:
    """POST/PUT/DELETE не ретраятся при таймауте, чтобы не дублировать мутации."""
    attempts = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal attempts
        attempts += 1
        raise httpx.ReadTimeout("timed out", request=request)

    async with KeitaroClient(_make_settings(), transport=httpx.MockTransport(handler), max_retries=2) as client:
        with pytest.raises(KeitaroError) as exc_info:
            await client.create_campaign({"name": "Camp"})

    assert attempts == 1
    assert exc_info.value.status_code == 504


async def test_client_handles_network_error() -> None:
    """Сетевой сбой преобразуется в KeitaroError с кодом 502."""

    def network_handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused", request=request)

    async with KeitaroClient(_make_settings(), transport=httpx.MockTransport(network_handler), max_retries=0) as client:
        with pytest.raises(KeitaroError) as exc_info:
            await client.list_domains()
    assert exc_info.value.status_code == 502


async def test_client_handles_invalid_json_and_empty_204() -> None:
    """Невалидный JSON вызывает KeitaroError, а пустой 204 возвращает None."""
    bad_transport = httpx.MockTransport(lambda _: httpx.Response(200, text="<html>oops</html>"))
    async with KeitaroClient(_make_settings(), transport=bad_transport) as client:
        with pytest.raises(KeitaroError):
            await client.list_groups()

    empty_transport = httpx.MockTransport(lambda _: httpx.Response(204))
    async with KeitaroClient(_make_settings(), transport=empty_transport) as client:
        assert await client.delete_campaign(1) is None


async def test_client_retries_idempotent_get_on_429_with_retry_after() -> None:
    """GET-запросы автоматически повторяются при 429/502/503/504 с учётом Retry-After."""
    attempts = 0

    def handler(_: httpx.Request) -> httpx.Response:
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            return httpx.Response(429, headers={"Retry-After": "0.01"}, json={"message": "Rate limited"})
        return httpx.Response(200, json=[{"id": 1, "name": "Offer 1"}])

    async with KeitaroClient(_make_settings(), transport=httpx.MockTransport(handler), max_retries=2) as client:
        result = await client.list_offers()

    assert attempts == 2
    assert result == [{"id": 1, "name": "Offer 1"}]


async def test_client_does_not_retry_non_idempotent_post_on_503() -> None:
    """POST/PUT/DELETE не ретраятся при 503, чтобы не дублировать мутации в трекере."""
    attempts = 0

    def handler(_: httpx.Request) -> httpx.Response:
        nonlocal attempts
        attempts += 1
        return httpx.Response(503, json={"message": "Service unavailable"})

    async with KeitaroClient(_make_settings(), transport=httpx.MockTransport(handler), max_retries=2) as client:
        with pytest.raises(KeitaroError) as exc_info:
            await client.create_campaign({"name": "Camp"})

    assert attempts == 1
    assert exc_info.value.upstream_status == 503


async def test_client_opens_circuit_breaker_after_timeouts() -> None:
    """После порога таймаутов клиент fail-fast'ит без новых запросов к upstream."""
    attempts = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal attempts
        attempts += 1
        raise httpx.ReadTimeout("timed out", request=request)

    settings = Settings(
        keitaro_base_url="https://keitaro.example.com",
        keitaro_api_key=SecretStr("secret-test-key"),
        keitaro_timeout_seconds=5.0,
        keitaro_circuit_failure_threshold=2,
        keitaro_circuit_cooldown_seconds=60.0,
        _env_file=None,  # type: ignore[call-arg]
    )
    async with KeitaroClient(settings, transport=httpx.MockTransport(handler), max_retries=0) as client:
        with pytest.raises(KeitaroError):
            await client.list_campaigns()
        with pytest.raises(KeitaroError):
            await client.list_offers()
        with pytest.raises(KeitaroError) as exc_info:
            await client.list_domains()

    assert attempts == 2
    assert exc_info.value.status_code == 503
    assert exc_info.value.code == "keitaro_circuit_open"


async def test_client_limits_concurrent_upstream_requests() -> None:
    """Семафор не даёт открыть больше N параллельных запросов к Keitaro."""
    import asyncio

    in_flight = 0
    max_in_flight = 0
    release = asyncio.Event()

    async def handler(request: httpx.Request) -> httpx.Response:
        nonlocal in_flight, max_in_flight
        in_flight += 1
        max_in_flight = max(max_in_flight, in_flight)
        await release.wait()
        in_flight -= 1
        return httpx.Response(200, json=[{"ok": True}])

    settings = Settings(
        keitaro_base_url="https://keitaro.example.com",
        keitaro_api_key=SecretStr("secret-test-key"),
        keitaro_timeout_seconds=5.0,
        keitaro_max_concurrent_requests=2,
        keitaro_circuit_failure_threshold=50,
        _env_file=None,  # type: ignore[call-arg]
    )

    transport = httpx.MockTransport(lambda request: httpx.Response(200, json=[]))
    # MockTransport синхронный — для проверки семафора используем реальный ASGI-подобный transport через route.
    # Поэтому эмулируем задержку через патч _client.request.
    async with KeitaroClient(settings, transport=transport, max_retries=0) as client:

        async def delayed_request(*args: object, **kwargs: object) -> httpx.Response:
            return await handler(httpx.Request("GET", "https://keitaro.example.com/admin_api/v1/campaigns"))

        client._client.request = delayed_request  # type: ignore[method-assign]
        tasks = [asyncio.create_task(client.list_campaigns()) for _ in range(5)]
        await asyncio.sleep(0.05)
        assert max_in_flight <= 2
        release.set()
        await asyncio.gather(*tasks)
        assert max_in_flight == 2

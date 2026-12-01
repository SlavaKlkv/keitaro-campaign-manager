"""Асинхронный HTTP-клиент для работы с Keitaro Admin API v1."""

import asyncio
import logging
import re
import time
from typing import Any, Protocol

import httpx

from app.config import Settings
from app.exceptions import UpstreamError

logger = logging.getLogger(__name__)

_RETRYABLE_STATUS_CODES = frozenset({429, 502, 503, 504})

# Типичные английские ответы Keitaro → текст для UI без HTTP-кодов и префиксов API.
_ALIAS_ALREADY_TAKEN_RE = re.compile(
    r"alias\s+['\"]([^'\"]+)['\"]\s+is already taken",
    re.IGNORECASE,
)
_NAME_ALREADY_TAKEN_RE = re.compile(
    r"name\s+['\"]([^'\"]+)['\"]\s+is already taken",
    re.IGNORECASE,
)


class KeitaroClientProtocol(Protocol):
    """Единый интерфейс для реального KeitaroClient и in-memory DemoKeitaroClient."""

    base_url: str

    async def close(self) -> None: ...

    async def list_campaigns(self, limit: int | None = None, offset: int | None = None) -> Any: ...

    async def get_campaign(self, campaign_id: int) -> Any: ...

    async def create_campaign(self, payload: dict[str, Any]) -> Any: ...

    async def update_campaign(self, campaign_id: int, payload: dict[str, Any]) -> Any: ...

    async def delete_campaign(self, campaign_id: int) -> Any: ...

    async def enable_campaign(self, campaign_id: int) -> Any: ...

    async def disable_campaign(self, campaign_id: int) -> Any: ...

    async def list_campaign_streams(self, campaign_id: int) -> Any: ...

    async def create_stream(self, payload: dict[str, Any]) -> Any: ...

    async def get_stream(self, stream_id: int) -> Any: ...

    async def update_stream(self, stream_id: int, payload: dict[str, Any]) -> Any: ...

    async def delete_stream(self, stream_id: int) -> Any: ...

    async def enable_stream(self, stream_id: int) -> Any: ...

    async def disable_stream(self, stream_id: int) -> Any: ...

    async def list_offers(self) -> Any: ...

    async def get_offer(self, offer_id: int) -> Any: ...

    async def list_groups(self, group_type: str = "campaigns") -> Any: ...

    async def list_domains(self) -> Any: ...

    async def list_traffic_sources(self) -> Any: ...


class KeitaroError(UpstreamError):
    """Ошибка взаимодействия с Keitaro Admin API."""

    def __init__(
        self,
        message: str,
        status_code: int = 502,
        upstream_status: int | None = None,
        code: str | None = None,
    ) -> None:
        resolved_code = code
        if resolved_code is None:
            if status_code == 504:
                resolved_code = "keitaro_timeout"
            elif upstream_status == 404 or status_code == 404:
                resolved_code = "keitaro_not_found"
            else:
                resolved_code = "keitaro_error"
        self.upstream_status = upstream_status
        super().__init__(message, status_code=status_code, code=resolved_code)


def _extract_error_detail(response: httpx.Response) -> str:
    """Извлекает диагностическое сообщение из ответа Keitaro при HTTP-ошибке."""
    try:
        payload = response.json()
    except ValueError:
        text = response.text.strip()
        return text[:300] if text else f"HTTP {response.status_code}"

    if isinstance(payload, dict):
        for key in ("message", "error", "detail"):
            val = payload.get(key)
            if isinstance(val, str) and val.strip():
                return val.strip()
        if isinstance(payload.get("errors"), (list, dict)):
            return str(payload["errors"])[:300]
    return f"HTTP {response.status_code}"


def humanize_keitaro_error_detail(detail: str) -> str:
    """Переводит известные ответы Keitaro в понятный для UI русский текст."""
    text = detail.strip()
    if not text:
        return "Не удалось выполнить операцию в Keitaro"

    match = _ALIAS_ALREADY_TAKEN_RE.search(text)
    if match:
        return f"Алиас «{match.group(1)}» уже занят. Укажите другой."

    match = _NAME_ALREADY_TAKEN_RE.search(text)
    if match:
        return f"Название «{match.group(1)}» уже занято. Укажите другое."

    if re.fullmatch(r"HTTP\s+\d{3}", text, flags=re.IGNORECASE):
        return "Не удалось выполнить операцию в Keitaro"

    return f"Не удалось выполнить операцию в Keitaro: {text}"


def _parse_retry_after(header_value: str | None) -> float | None:
    """Разбирает числовой заголовок Retry-After с ограничением сверху до 2.0 с."""
    if not header_value:
        return None
    try:
        seconds = float(header_value.strip())
    except ValueError:
        return None
    return min(max(0.0, seconds), 2.0)


class KeitaroClient:
    """Обёртка над httpx.AsyncClient с Api-Key, лимитом параллелизма и circuit breaker."""

    def __init__(
        self,
        settings: Settings,
        *,
        base_url: str | None = None,
        api_key: str | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
        max_retries: int | None = None,
        retry_backoff_seconds: float = 0.15,
    ) -> None:
        resolved_base = (
            Settings.normalize_keitaro_base_url(base_url) if base_url is not None else settings.keitaro_base_url
        )
        resolved_key = api_key if api_key is not None else settings.keitaro_api_key.get_secret_value()
        self.base_url = resolved_base.rstrip("/")
        self._max_retries = settings.keitaro_max_retries if max_retries is None else max(0, max_retries)
        self._retry_backoff_seconds = max(0.0, retry_backoff_seconds)
        self._max_concurrent = max(1, settings.keitaro_max_concurrent_requests)
        self._circuit_failure_threshold = max(1, settings.keitaro_circuit_failure_threshold)
        self._circuit_cooldown_seconds = max(0.1, settings.keitaro_circuit_cooldown_seconds)
        self._semaphore = asyncio.Semaphore(self._max_concurrent)
        self._consecutive_failures = 0
        self._circuit_opened_at: float | None = None

        client_kwargs: dict[str, Any] = {
            "base_url": f"{self.base_url}/admin_api/v1/",
            "headers": {"Api-Key": resolved_key},
            "timeout": settings.keitaro_timeout_seconds,
            "transport": transport,
        }
        if transport is None:
            # Пул httpx не шире семафора: иначе «лишние» коннекты всё равно давят upstream.
            client_kwargs["limits"] = httpx.Limits(
                max_connections=self._max_concurrent,
                max_keepalive_connections=min(self._max_concurrent, 10),
            )
        self._client = httpx.AsyncClient(**client_kwargs)

    async def __aenter__(self) -> KeitaroClient:
        return self

    async def __aexit__(self, *args: object) -> None:
        await self.close()

    async def close(self) -> None:
        """Закрывает внутренний пул соединений httpx."""
        await self._client.aclose()

    def _compute_retry_delay(self, attempt: int, response: httpx.Response | None = None) -> float:
        if response is not None and response.status_code == 429:
            retry_after = _parse_retry_after(response.headers.get("Retry-After"))
            if retry_after is not None:
                return retry_after
        return self._retry_backoff_seconds * (2**attempt)

    def _raise_if_circuit_open(self) -> None:
        """Fail-fast, пока circuit breaker открыт после серии сбоев upstream."""
        if self._circuit_opened_at is None:
            return
        elapsed = time.monotonic() - self._circuit_opened_at
        if elapsed < self._circuit_cooldown_seconds:
            raise KeitaroError(
                "Keitaro временно недоступен (circuit breaker), повтор позже",
                status_code=503,
                code="keitaro_circuit_open",
            )
        logger.info(
            "Circuit breaker для %s закрывается после %.1f с охлаждения",
            self.base_url,
            elapsed,
        )
        self._circuit_opened_at = None
        self._consecutive_failures = 0

    def _record_success(self) -> None:
        self._consecutive_failures = 0
        self._circuit_opened_at = None

    def _record_failure(self) -> None:
        self._consecutive_failures += 1
        if self._consecutive_failures < self._circuit_failure_threshold:
            return
        if self._circuit_opened_at is None:
            logger.warning(
                "Circuit breaker открыт для %s после %d сбоев подряд (cooldown=%.1f с)",
                self.base_url,
                self._consecutive_failures,
                self._circuit_cooldown_seconds,
            )
        self._circuit_opened_at = time.monotonic()

    async def _request(
        self,
        method: str,
        path: str,
        *,
        params: dict[str, str | int] | None = None,
        json_body: dict[str, Any] | None = None,
    ) -> Any:
        self._raise_if_circuit_open()
        async with self._semaphore:
            # Повторная проверка: пока ждали слот, breaker мог открыться.
            self._raise_if_circuit_open()
            return await self._request_with_retries(method, path, params=params, json_body=json_body)

    async def _request_with_retries(
        self,
        method: str,
        path: str,
        *,
        params: dict[str, str | int] | None = None,
        json_body: dict[str, Any] | None = None,
    ) -> Any:
        is_idempotent_get = method.upper() == "GET"
        # Таймауты не ретраим: длинные удержания коннектов добивают слабый стенд.
        attempts = (self._max_retries + 1) if is_idempotent_get else 1
        response: httpx.Response | None = None

        for attempt in range(attempts):
            try:
                response = await self._client.request(
                    method,
                    path.lstrip("/"),
                    params=params,
                    json=json_body,
                )
            except httpx.TimeoutException as exc:
                self._record_failure()
                raise KeitaroError("Превышено время ожидания ответа от Keitaro API", status_code=504) from exc
            except (httpx.ConnectError, httpx.RemoteProtocolError) as exc:
                if is_idempotent_get and attempt + 1 < attempts:
                    delay = self._compute_retry_delay(attempt)
                    logger.warning(
                        "Сбой соединения при GET %s (попытка %d/%d), повтор через %.2f с: %s",
                        path,
                        attempt + 1,
                        attempts,
                        delay,
                        exc,
                    )
                    await asyncio.sleep(delay)
                    continue
                self._record_failure()
                raise KeitaroError("Не удалось подключиться к серверу Keitaro API", status_code=502) from exc
            except httpx.RequestError as exc:
                self._record_failure()
                raise KeitaroError("Не удалось подключиться к серверу Keitaro API", status_code=502) from exc

            if is_idempotent_get and response.status_code in _RETRYABLE_STATUS_CODES and attempt + 1 < attempts:
                delay = self._compute_retry_delay(attempt, response)
                logger.warning(
                    "Keitaro API вернул HTTP %d на GET %s (попытка %d/%d), повтор через %.2f с",
                    response.status_code,
                    path,
                    attempt + 1,
                    attempts,
                    delay,
                )
                await asyncio.sleep(delay)
                continue
            break

        assert response is not None

        if response.status_code in (401, 403):
            self._record_failure()
            raise KeitaroError(
                "Keitaro API отклонил ключ авторизации",
                status_code=502,
                upstream_status=response.status_code,
            )

        if response.is_error:
            if response.status_code >= 500:
                self._record_failure()
            detail = _extract_error_detail(response)
            raise KeitaroError(
                humanize_keitaro_error_detail(detail),
                status_code=502,
                upstream_status=response.status_code,
            )

        if response.status_code == 204 or not response.content.strip():
            self._record_success()
            return None

        try:
            payload = response.json()
        except ValueError as exc:
            self._record_failure()
            raise KeitaroError("Keitaro API вернул некорректный JSON", status_code=502) from exc

        self._record_success()
        return payload

    # --- Campaigns ---

    async def list_campaigns(
        self,
        limit: int | None = None,
        offset: int | None = None,
    ) -> Any:
        """Возвращает список кампаний (опционально с limit/offset)."""
        params: dict[str, str | int] = {}
        if limit is not None:
            params["limit"] = limit
        if offset is not None:
            params["offset"] = offset
        return await self._request("GET", "campaigns", params=params or None)

    async def get_campaign(self, campaign_id: int) -> Any:
        """Возвращает детальную информацию о кампании по ID."""
        return await self._request("GET", f"campaigns/{campaign_id}")

    async def create_campaign(self, payload: dict[str, Any]) -> Any:
        """Создаёт кампанию в Keitaro."""
        return await self._request("POST", "campaigns", json_body=payload)

    async def update_campaign(self, campaign_id: int, payload: dict[str, Any]) -> Any:
        """Обновляет параметры существующей кампании."""
        return await self._request("PUT", f"campaigns/{campaign_id}", json_body=payload)

    async def delete_campaign(self, campaign_id: int) -> Any:
        """Удаляет кампанию по ID."""
        return await self._request("DELETE", f"campaigns/{campaign_id}")

    async def enable_campaign(self, campaign_id: int) -> Any:
        """Включает кампанию."""
        return await self._request("POST", f"campaigns/{campaign_id}/enable", json_body={})

    async def disable_campaign(self, campaign_id: int) -> Any:
        """Выключает кампанию."""
        return await self._request("POST", f"campaigns/{campaign_id}/disable", json_body={})

    async def list_campaign_streams(self, campaign_id: int) -> Any:
        """Возвращает потоки указанной кампании."""
        return await self._request("GET", f"campaigns/{campaign_id}/streams")

    # --- Streams ---

    async def create_stream(self, payload: dict[str, Any]) -> Any:
        """Создаёт поток в кампании."""
        return await self._request("POST", "streams", json_body=payload)

    async def get_stream(self, stream_id: int) -> Any:
        """Возвращает поток по ID."""
        return await self._request("GET", f"streams/{stream_id}")

    async def update_stream(self, stream_id: int, payload: dict[str, Any]) -> Any:
        """Обновляет поток по ID (включая список офферов и их доли)."""
        return await self._request("PUT", f"streams/{stream_id}", json_body=payload)

    async def delete_stream(self, stream_id: int) -> Any:
        """Удаляет поток по ID."""
        return await self._request("DELETE", f"streams/{stream_id}")

    async def enable_stream(self, stream_id: int) -> Any:
        """Включает поток."""
        return await self._request("POST", f"streams/{stream_id}/enable", json_body={})

    async def disable_stream(self, stream_id: int) -> Any:
        """Выключает поток."""
        return await self._request("POST", f"streams/{stream_id}/disable", json_body={})

    # --- Offers ---

    async def list_offers(self) -> Any:
        """Возвращает список офферов."""
        return await self._request("GET", "offers")

    async def get_offer(self, offer_id: int) -> Any:
        """Возвращает информацию об оффере по ID."""
        return await self._request("GET", f"offers/{offer_id}")

    # --- Misc ---

    async def list_groups(self, group_type: str = "campaigns") -> Any:
        """Возвращает группы указанного типа (по умолчанию campaigns)."""
        return await self._request("GET", "groups", params={"type": group_type})

    async def list_domains(self) -> Any:
        """Возвращает список припаркованных доменов."""
        return await self._request("GET", "domains")

    async def list_traffic_sources(self) -> Any:
        """Возвращает список источников трафика."""
        return await self._request("GET", "traffic_sources")

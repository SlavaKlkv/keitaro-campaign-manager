"""Точка входа FastAPI-приложения Keitaro Campaign Manager."""

import asyncio
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
import logging
import re
import time
import uuid

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.middleware.base import RequestResponseEndpoint
from starlette.responses import Response

from app.api.health import router as health_router
from app.api.v1.router import router as api_v1_router
from app.auth import (
    current_actor,
    current_request_id,
    resolve_actor,
    unauthorized_response,
    warn_if_partial_auth_config,
)
from app.config import get_settings
from app.database import engine
from app.deps import close_all_keitaro_clients
from app.keitaro import KeitaroError
from app.logging_config import configure_logging
from app.monitor import health_monitor_loop, stop_background_task
from app.profiles import current_profile_id

logger = logging.getLogger(__name__)

_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")


def _resolve_request_id(request: Request) -> str:
    """Извлекает валидный X-Request-ID из заголовка запроса или генерирует новый."""
    raw = request.headers.get("X-Request-ID", "").strip()
    if raw and _REQUEST_ID_RE.fullmatch(raw):
        return raw
    return uuid.uuid4().hex[:16]


def _apply_security_headers(response: Response, request_id: str) -> None:
    """Проставляет заголовки трассировки и базовой HTTP-безопасности."""
    response.headers["X-Request-ID"] = request_id
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncGenerator[None]:
    """Инициализирует логирование, фоновый Health-мониторинг и освобождает ресурсы при остановке."""
    settings = get_settings()
    configure_logging(settings)
    warn_if_partial_auth_config(settings)

    task: asyncio.Task[None] | None = None
    if settings.health_monitor_interval_seconds > 0:
        task = asyncio.create_task(health_monitor_loop(settings.health_monitor_interval_seconds))
    try:
        yield
    finally:
        await stop_background_task(task)
        await close_all_keitaro_clients()
        engine.dispose()


def create_app() -> FastAPI:
    """Создаёт и конфигурирует экземпляр FastAPI."""
    settings = get_settings()
    application = FastAPI(
        title=settings.app_name,
        version="0.1.0",
        description="API-обёртка для создания кампаний и управления потоками/офферами Keitaro",
        lifespan=lifespan,
    )

    @application.exception_handler(KeitaroError)
    async def keitaro_error_handler(_request: Request, exc: KeitaroError) -> JSONResponse:
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.message})

    @application.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
        logger.exception(
            "Необработанное исключение %s %s: %s",
            request.method,
            request.url.path,
            exc,
        )
        return JSONResponse(status_code=500, content={"detail": "Внутренняя ошибка сервера"})

    @application.middleware("http")
    async def actor_and_auth_middleware(
        request: Request,
        call_next: RequestResponseEndpoint,
    ) -> Response:
        request_id = _resolve_request_id(request)
        req_token = current_request_id.set(request_id)
        current_settings = get_settings()
        ok, actor = resolve_actor(request, current_settings)
        if not ok:
            try:
                resp = unauthorized_response()
                _apply_security_headers(resp, request_id)
                return resp
            finally:
                current_request_id.reset(req_token)

        profile_header = request.headers.get("X-Keitaro-Profile", "").strip()
        actor_token = current_actor.set(actor)
        profile_token = current_profile_id.set(profile_header)
        started = time.perf_counter()
        try:
            response = await call_next(request)
            _apply_security_headers(response, request_id)
            elapsed_ms = (time.perf_counter() - started) * 1000.0
            log_level = logging.DEBUG if request.url.path == "/health" else logging.INFO
            logger.log(
                log_level,
                "%s %s -> %d (%.1f ms) actor=%s profile=%s",
                request.method,
                request.url.path,
                response.status_code,
                elapsed_ms,
                actor,
                profile_header or "default",
            )
            return response
        finally:
            current_profile_id.reset(profile_token)
            current_actor.reset(actor_token)
            current_request_id.reset(req_token)

    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["X-Total-Count", "X-Request-ID"],
    )

    application.include_router(health_router)
    application.include_router(api_v1_router)
    return application


app = create_app()

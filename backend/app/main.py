"""Точка входа FastAPI-приложения Keitaro Campaign Manager."""

import asyncio
from collections.abc import AsyncGenerator, Awaitable, Callable
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from starlette.responses import Response

from app.api.health import router as health_router
from app.api.v1.router import router as api_v1_router
from app.auth import current_actor, resolve_actor, unauthorized_response
from app.config import get_settings
from app.monitor import health_monitor_loop, stop_background_task
from app.profiles import current_profile_id


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncGenerator[None]:
    """Управляет фоновым циклом Health-мониторинга при старте и остановке приложения."""
    settings = get_settings()
    task: asyncio.Task[None] | None = None
    if settings.health_monitor_interval_seconds > 0:
        task = asyncio.create_task(health_monitor_loop(settings.health_monitor_interval_seconds))
    try:
        yield
    finally:
        await stop_background_task(task)


def create_app() -> FastAPI:
    """Создаёт и конфигурирует экземпляр FastAPI."""
    settings = get_settings()
    application = FastAPI(
        title=settings.app_name,
        version="0.1.0",
        description="API-обёртка для создания кампаний и управления потоками/офферами Keitaro",
        lifespan=lifespan,
    )

    @application.middleware("http")
    async def actor_and_auth_middleware(
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        current_settings = get_settings()
        ok, actor = resolve_actor(request, current_settings)
        if not ok:
            return unauthorized_response()
        profile_header = request.headers.get("X-Keitaro-Profile", "").strip()
        actor_token = current_actor.set(actor)
        profile_token = current_profile_id.set(profile_header)
        try:
            return await call_next(request)
        finally:
            current_profile_id.reset(profile_token)
            current_actor.reset(actor_token)

    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["X-Total-Count"],
    )

    application.include_router(health_router)
    application.include_router(api_v1_router)
    return application


app = create_app()

"""Контекст текущего оператора (actor), request_id и опциональная HTTP Basic-авторизация."""

import base64
from contextvars import ContextVar
import logging
import re
import secrets

from fastapi import Request
from fastapi.responses import JSONResponse

from app.config import Settings

logger = logging.getLogger(__name__)

current_actor: ContextVar[str] = ContextVar("current_actor", default="anonymous")
current_request_id: ContextVar[str] = ContextVar("current_request_id", default="-")

_CONTROL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f]+")
_PROTECTED_PREFIXES = ("/api/", "/docs", "/redoc", "/openapi.json")


def get_current_actor() -> str:
    """Возвращает идентификатор текущего оператора из контекста запроса."""
    return current_actor.get()


def get_current_request_id() -> str:
    """Возвращает идентификатор текущего HTTP-запроса из контекста."""
    return current_request_id.get()


def _sanitize_actor(raw: str) -> str:
    """Удаляет управляющие символы из X-Actor и ограничивает длину до 128 символов."""
    cleaned = _CONTROL_CHARS_RE.sub(" ", raw).strip()
    return cleaned[:128]


def is_basic_auth_enabled(settings: Settings) -> bool:
    """Проверяет, включена ли базовая авторизация в настройках."""
    return bool(settings.auth_username.strip() and settings.auth_password.get_secret_value())


def warn_if_partial_auth_config(settings: Settings) -> None:
    """Предупреждает в логе, если задан только логин или только пароль Basic Auth."""
    has_user = bool(settings.auth_username.strip())
    has_pass = bool(settings.auth_password.get_secret_value())
    if has_user != has_pass:
        logger.warning(
            "Задана неполная конфигурация HTTP Basic Auth (AUTH_USERNAME / AUTH_PASSWORD); защита отключена."
        )


def verify_basic_auth_header(header_value: str | None, settings: Settings) -> str | None:
    """Проверяет заголовок Authorization: Basic ... и возвращает имя пользователя при успехе."""
    if not header_value or not header_value.lower().startswith("basic "):
        return None
    encoded = header_value.split(" ", 1)[1].strip()
    try:
        decoded = base64.b64decode(encoded, validate=True).decode("utf-8")
    except Exception:
        return None
    if ":" not in decoded:
        return None
    username, password = decoded.split(":", 1)
    expected_user = settings.auth_username.strip()
    expected_pass = settings.auth_password.get_secret_value()
    if secrets.compare_digest(username.encode(), expected_user.encode()) and secrets.compare_digest(
        password.encode(), expected_pass.encode()
    ):
        return username
    return None


def unauthorized_response() -> JSONResponse:
    """Возвращает 401 Unauthorized с заголовком WWW-Authenticate."""
    return JSONResponse(
        status_code=401,
        content={
            "detail": "Требуется авторизация (HTTP Basic Auth)",
            "code": "unauthorized",
            "request_id": get_current_request_id(),
        },
        headers={"WWW-Authenticate": 'Basic realm="KT Studio"'},
    )


def resolve_actor(request: Request, settings: Settings) -> tuple[bool, str]:
    """Проверяет авторизацию для защищённых маршрутов и определяет имя оператора."""
    if request.method == "OPTIONS":
        return True, "anonymous"

    header_actor = _sanitize_actor(request.headers.get("X-Actor", ""))
    path = request.url.path
    if is_basic_auth_enabled(settings) and path.startswith(_PROTECTED_PREFIXES):
        authed_user = verify_basic_auth_header(request.headers.get("Authorization"), settings)
        if authed_user is None:
            return False, "anonymous"
        # При включённой Basic Auth доверяем только подтверждённому логину, а не заголовку X-Actor
        return True, authed_user

    return True, header_actor or "anonymous"

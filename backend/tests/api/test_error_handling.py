"""Тесты единой системы исключений, обработчиков ошибок FastAPI и защиты X-Actor."""

import base64

from fastapi import APIRouter
from fastapi.testclient import TestClient
from pydantic import SecretStr
import pytest
from starlette.requests import Request

from app.auth import resolve_actor
from app.config import Settings, get_settings
from app.exceptions import (
    AppError,
    BadRequestError,
    ConflictError,
    NotFoundError,
    ServiceUnavailableError,
    UpstreamError,
    ValidationAppError,
    humanize_validation_errors,
)
from app.keitaro import KeitaroError
from app.main import create_app


def test_humanize_validation_errors_strips_pydantic_prefixes() -> None:
    """Кастомные ValueError/AssertionError отдаются без технического префикса Pydantic."""
    cleaned = humanize_validation_errors(
        [
            {
                "type": "value_error",
                "loc": ["body"],
                "msg": "Value error, Целевой домен должен отличаться от исходного",
                "ctx": {"error": ValueError("Целевой домен должен отличаться от исходного")},
            },
            {
                "type": "assertion_error",
                "loc": ["body", "name"],
                "msg": "Assertion failed, Название не должно быть пустым",
                "ctx": {"error": AssertionError("Название не должно быть пустым")},
            },
            {
                "type": "missing",
                "loc": ["body", "id"],
                "msg": "Field required",
            },
        ]
    )
    assert cleaned[0]["msg"] == "Целевой домен должен отличаться от исходного"
    assert cleaned[0]["ctx"]["error"] == "Целевой домен должен отличаться от исходного"
    assert cleaned[1]["msg"] == "Название не должно быть пустым"
    assert cleaned[2]["msg"] == "Field required"


def test_app_error_hierarchy_and_keitaro_error_codes() -> None:
    """Проверяет статусы, коды и детали в иерархии AppError и KeitaroError."""
    assert BadRequestError("bad").status_code == 400
    assert BadRequestError("bad").code == "bad_request"
    assert NotFoundError("missing").status_code == 404
    assert NotFoundError("missing").code == "not_found"
    assert ConflictError("conflict").status_code == 409
    assert ConflictError("conflict").code == "conflict"
    assert ValidationAppError("invalid").status_code == 422
    assert ValidationAppError("invalid").code == "validation_error"
    assert UpstreamError("upstream").status_code == 502
    assert UpstreamError("upstream").code == "upstream_error"
    assert ServiceUnavailableError("down").status_code == 503
    assert ServiceUnavailableError("down").code == "service_unavailable"

    custom = AppError("custom", status_code=418, code="teapot", details={"hint": "tea"})
    assert custom.status_code == 418
    assert custom.code == "teapot"
    assert custom.details == {"hint": "tea"}

    err_timeout = KeitaroError("timeout", status_code=504)
    assert isinstance(err_timeout, UpstreamError)
    assert err_timeout.code == "keitaro_timeout"

    err_not_found = KeitaroError("missing", status_code=502, upstream_status=404)
    assert err_not_found.code == "keitaro_not_found"

    err_generic = KeitaroError("bad", status_code=502, upstream_status=500)
    assert err_generic.code == "keitaro_error"


def test_unified_error_handlers_format_detail_code_and_request_id() -> None:
    """Глобальные обработчики FastAPI возвращают detail, code и X-Request-ID."""
    app = create_app()
    probe = APIRouter()

    @probe.get("/probe/app-error")
    def _app_error() -> None:
        raise ConflictError("Конфликт данных", details=[{"field": "name"}])

    @probe.get("/probe/keitaro-error")
    def _keitaro_error() -> None:
        raise KeitaroError("Таймаут Keitaro", status_code=504)

    @probe.get("/probe/unhandled")
    def _unhandled() -> None:
        raise RuntimeError("boom")

    @probe.get("/probe/validation")
    def _validation(count: int) -> dict[str, int]:
        return {"count": count}

    app.include_router(probe)

    with TestClient(app, raise_server_exceptions=False) as client:
        r_app = client.get("/probe/app-error", headers={"X-Request-ID": "req-app-1"})
        assert r_app.status_code == 409
        assert r_app.headers["X-Request-ID"] == "req-app-1"
        assert r_app.json() == {
            "detail": "Конфликт данных",
            "code": "conflict",
            "request_id": "req-app-1",
            "errors": [{"field": "name"}],
        }

        r_kt = client.get("/probe/keitaro-error", headers={"X-Request-ID": "req-kt-1"})
        assert r_kt.status_code == 504
        assert r_kt.json() == {
            "detail": "Таймаут Keitaro",
            "code": "keitaro_timeout",
            "request_id": "req-kt-1",
        }

        r_val = client.get("/probe/validation?count=abc", headers={"X-Request-ID": "req-val-1"})
        assert r_val.status_code == 422
        body_val = r_val.json()
        assert body_val["code"] == "validation_error"
        assert body_val["request_id"] == "req-val-1"
        assert isinstance(body_val["detail"], list)
        assert isinstance(body_val["errors"], list)
        for item in body_val["detail"]:
            if isinstance(item, dict) and isinstance(item.get("msg"), str):
                assert not item["msg"].startswith("Value error, ")
                assert not item["msg"].startswith("Assertion failed, ")

        r_http = client.get("/probe/does-not-exist", headers={"X-Request-ID": "req-404-1"})
        assert r_http.status_code == 404
        assert r_http.json() == {
            "detail": "Not Found",
            "code": "http_404",
            "request_id": "req-404-1",
        }

        r_500 = client.get("/probe/unhandled", headers={"X-Request-ID": "req-500-1"})
        assert r_500.status_code == 500
        assert r_500.json() == {
            "detail": "Внутренняя ошибка сервера",
            "code": "internal_error",
            "request_id": "req-500-1",
        }


def test_basic_auth_ignores_spoofed_x_actor_header(
    api_client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """При включённой Basic Auth поддельный X-Actor не перебивает реального пользователя."""
    token = base64.b64encode(b"lead:secret123").decode("ascii")
    settings = Settings(
        demo_mode=True,
        auth_username="lead",
        auth_password=SecretStr("secret123"),
    )
    req = Request(
        {
            "type": "http",
            "method": "GET",
            "path": "/api/v1/meta",
            "headers": [
                (b"authorization", f"Basic {token}".encode("ascii")),
                (b"x-actor", b"spoofed_admin"),
            ],
        }
    )
    ok, actor = resolve_actor(req, settings)
    assert ok is True
    assert actor == "lead"

    monkeypatch.setenv("AUTH_USERNAME", "lead")
    monkeypatch.setenv("AUTH_PASSWORD", "secret123")
    get_settings.cache_clear()
    try:
        r_unauth = api_client.get("/api/v1/templates")
        assert r_unauth.status_code == 401
        assert r_unauth.json()["code"] == "unauthorized"

        r_tpl = api_client.post(
            "/api/v1/templates",
            headers={
                "Authorization": f"Basic {token}",
                "X-Actor": "spoofed_admin",
            },
            json={"name": "AuditCheck", "kind": "split", "payload": {"offers": []}},
        )
        assert r_tpl.status_code == 201

        r_logs = api_client.get(
            "/api/v1/logs?operation=template.create",
            headers={"Authorization": f"Basic {token}"},
        )
        assert r_logs.status_code == 200
        items = r_logs.json()
        assert items[0]["actor"] == "lead"
    finally:
        get_settings.cache_clear()


def test_basic_auth_protection(demo_api_client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    """При заданных AUTH_USERNAME и AUTH_PASSWORD эндпоинты /api/v1/* требуют Basic Auth, /health открыт."""
    monkeypatch.setenv("AUTH_USERNAME", "lead")
    monkeypatch.setenv("AUTH_PASSWORD", "secret123")
    get_settings.cache_clear()
    try:
        assert demo_api_client.get("/health").status_code == 200
        assert demo_api_client.get("/api/v1/meta").status_code == 401

        token = base64.b64encode(b"lead:secret123").decode("ascii")
        authed = demo_api_client.get(
            "/api/v1/meta",
            headers={"Authorization": f"Basic {token}"},
        )
        assert authed.status_code == 200
    finally:
        get_settings.cache_clear()

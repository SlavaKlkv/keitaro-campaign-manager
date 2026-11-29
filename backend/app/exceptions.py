"""Единая иерархия доменных и прикладных исключений сервиса."""

from typing import Any


class AppError(Exception):
    """Базовое исключение приложения с HTTP-статусом, машинным кодом и деталями."""

    status_code: int = 500
    code: str = "app_error"

    def __init__(
        self,
        message: str,
        *,
        status_code: int | None = None,
        code: str | None = None,
        details: Any | None = None,
    ) -> None:
        self.message = message
        if status_code is not None:
            self.status_code = status_code
        if code is not None:
            self.code = code
        self.details = details
        super().__init__(message)


class BadRequestError(AppError):
    """Некорректный запрос клиента (HTTP 400)."""

    status_code = 400
    code = "bad_request"


class NotFoundError(AppError):
    """Запрашиваемый ресурс не найден (HTTP 404)."""

    status_code = 404
    code = "not_found"


class ConflictError(AppError):
    """Конфликт состояния ресурса (HTTP 409)."""

    status_code = 409
    code = "conflict"


class ValidationAppError(AppError):
    """Ошибка бизнес-валидации входных данных (HTTP 422)."""

    status_code = 422
    code = "validation_error"


class UpstreamError(AppError):
    """Ошибка взаимодействия с внешним сервисом (HTTP 502 / 504)."""

    status_code = 502
    code = "upstream_error"


class ServiceUnavailableError(AppError):
    """Сервис или интеграция временно недоступны или не настроены (HTTP 503)."""

    status_code = 503
    code = "service_unavailable"

"""Конфигурация приложения через переменные окружения и файл .env."""

from functools import lru_cache
import re
from typing import Literal

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Настройки сервиса, считываемые из окружения или корневого .env."""

    app_name: str = "Keitaro Campaign Manager"
    database_url: str = "postgresql+psycopg://postgres:postgres@localhost:5432/keitaro_manager"
    keitaro_base_url: str = ""
    keitaro_api_key: SecretStr = SecretStr("")
    keitaro_timeout_seconds: float = Field(default=20.0, gt=0.0)
    keitaro_max_retries: int = Field(default=2, ge=0, le=5)
    # Ограничение параллелизма и circuit breaker, чтобы не добивать слабый стенд Keitaro.
    keitaro_max_concurrent_requests: int = Field(default=4, ge=1, le=50)
    keitaro_circuit_failure_threshold: int = Field(default=3, ge=1, le=50)
    keitaro_circuit_cooldown_seconds: float = Field(default=30.0, gt=0.0)
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    # Логирование
    log_level: str = "INFO"
    log_format: Literal["text", "json"] = "text"

    # Надёжность, кэширование и настраиваемые дефолты (Этап 6)
    keitaro_cache_ttl_seconds: int = Field(default=60, ge=0)
    campaign_name_prefix: str = ""
    safe_redirect_url: str = "https://google.com"
    default_domain_id: int | None = None
    default_group_id: int | None = None
    default_traffic_source_id: int | None = None
    demo_mode: bool = False

    # Авторизация и аудит операторов
    auth_username: str = ""
    auth_password: SecretStr = SecretStr("")

    # Мульти-трекеры и фоновый Health-мониторинг
    keitaro_profiles_json: str = ""
    health_monitor_interval_seconds: int = Field(default=0, ge=0)
    alert_webhook_url: str = ""
    alert_telegram_bot_token: SecretStr = SecretStr("")
    alert_telegram_chat_id: str = ""

    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @field_validator("log_level")
    @classmethod
    def normalize_log_level(cls, value: str) -> str:
        """Нормализует уровень логирования и проверяет его корректность."""
        cleaned = value.strip().upper() or "INFO"
        if cleaned not in {"DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"}:
            raise ValueError(f"Неподдерживаемый уровень логирования LOG_LEVEL: {value}")
        return cleaned

    @field_validator("log_format", mode="before")
    @classmethod
    def normalize_log_format(cls, value: object) -> str:
        """Нормализует формат логов (text/json)."""
        if value is None:
            return "text"
        cleaned = str(value).strip().lower() or "text"
        if cleaned not in {"text", "json"}:
            raise ValueError(f"Неподдерживаемый формат логов LOG_FORMAT: {value}")
        return cleaned

    @field_validator("keitaro_base_url")
    @classmethod
    def normalize_keitaro_base_url(cls, value: str) -> str:
        """Удаляет хвостовые слэши и суффиксы /admin, /admin_api, /admin_api/v1."""
        cleaned = value.strip().rstrip("/")
        cleaned = re.sub(r"(/admin_api(/v\d+)?|/admin)+$", "", cleaned, flags=re.IGNORECASE)
        return cleaned.rstrip("/")

    @field_validator("safe_redirect_url")
    @classmethod
    def normalize_safe_redirect_url(cls, value: str) -> str:
        """Подставляет https://google.com, если SAFE_REDIRECT_URL пустой."""
        cleaned = value.strip()
        return cleaned or "https://google.com"

    @field_validator("default_domain_id", "default_group_id", "default_traffic_source_id", mode="before")
    @classmethod
    def parse_optional_int(cls, value: object) -> int | None:
        """Преобразует пустую строку из .env в None для опциональных ID."""
        if value is None or (isinstance(value, str) and not value.strip()):
            return None
        if isinstance(value, (int, float, str)):
            return int(value)
        raise ValueError(f"Ожидалось целое число или строка, получено {type(value).__name__}")

    @property
    def cors_origins_list(self) -> list[str]:
        """Возвращает список разрешённых origin для CORS."""
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]


@lru_cache
def get_settings() -> Settings:
    """Кэшированный доступ к настройкам приложения."""
    return Settings()

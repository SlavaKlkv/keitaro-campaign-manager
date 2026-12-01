"""Контракты API: history."""

from datetime import datetime
import json
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator


class OperationLogItem(BaseModel):
    """Запись журнала операций."""

    id: int
    operation: str
    resource_type: str
    resource_id: int | None
    summary: str
    status: str
    actor: str | None = None
    details: dict[str, Any] | None = None
    created_at: datetime


class CampaignTemplateCreateRequest(BaseModel):
    """Запрос на сохранение шаблона кампании или пресета сплита офферов."""

    name: str = Field(min_length=1, max_length=120)
    kind: Literal["campaign", "split"]
    payload: dict[str, Any]

    @field_validator("name")
    @classmethod
    def validate_template_name(cls, value: str) -> str:
        """Обрезает пробелы и запрещает пустое название шаблона."""
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Название шаблона не должно быть пустым")
        return cleaned

    @field_validator("payload")
    @classmethod
    def validate_payload_size(cls, value: dict[str, Any]) -> dict[str, Any]:
        """Ограничивает размер payload шаблона до 64 КБ для защиты БД."""
        encoded = json.dumps(value, ensure_ascii=False).encode("utf-8")
        if len(encoded) > 65536:
            raise ValueError("Размер payload шаблона превышает 64 КБ")
        return value


class CampaignTemplateItem(BaseModel):
    """Сохранённый шаблон настроек кампании или пресет сплита."""

    id: int
    name: str
    kind: Literal["campaign", "split"]
    payload: dict[str, Any]
    created_at: datetime

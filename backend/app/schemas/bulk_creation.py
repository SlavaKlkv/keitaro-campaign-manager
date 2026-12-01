"""Контракты API: bulk_creation."""

from pydantic import BaseModel, Field, field_validator

from .validation import _normalize_country_list
from .versions import VersionedRequest


class BulkCampaignCreateItem(BaseModel):
    """Одна строка пакета массового создания кампаний."""

    name: str = Field(min_length=1, max_length=120)
    country_code: str = Field(min_length=2, max_length=2, pattern="^[A-Za-z]{2}$")
    offer_id: int = Field(gt=0)
    alias: str | None = Field(default=None, min_length=1, max_length=80, pattern="^[a-zA-Z0-9_-]+$")

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Название кампании не должно быть пустым")
        return cleaned

    @field_validator("country_code")
    @classmethod
    def normalize_country_code(cls, value: str) -> str:
        return value.strip().upper()


class BulkCampaignCreateRequest(BaseModel):
    """Запрос на массовое создание кампаний."""

    domain_id: int = Field(gt=0)
    group_id: int = Field(gt=0)
    traffic_source_id: int = Field(gt=0)
    items: list[BulkCampaignCreateItem] = Field(min_length=1, max_length=100)


class BulkCampaignResultItem(BaseModel):
    """Результат обработки одной строки пакета создания кампаний."""

    index: int
    name: str
    country_code: str
    offer_id: int
    status: str
    campaign_id: int | None = None
    tracking_url: str | None = None
    keitaro_url: str | None = None
    error: str | None = None


class BulkCampaignCreateResponse(BaseModel):
    """Итог массового создания кампаний."""

    total: int
    succeeded: int
    failed: int
    results: list[BulkCampaignResultItem]


class CloneGeosRequest(VersionedRequest):
    """Запрос на клонирование кампании на список GEO."""

    country_codes: list[str] = Field(min_length=1, max_length=50)

    @field_validator("country_codes")
    @classmethod
    def normalize_geos(cls, values: list[str]) -> list[str]:
        """Нормализует список GEO-кодов без дубликатов."""
        cleaned = _normalize_country_list(values)
        if not cleaned:
            raise ValueError("Укажите хотя бы один GEO-код")
        return cleaned


class CloneGeoResultItem(BaseModel):
    """Результат клонирования кампании на одно GEO."""

    country_code: str
    status: str
    campaign_id: int | None = None
    name: str | None = None
    tracking_url: str | None = None
    keitaro_url: str | None = None
    error: str | None = None


class CloneGeosResponse(BaseModel):
    """Итог клонирования кампании на пачку GEO."""

    source_campaign_id: int
    total: int
    succeeded: int
    failed: int
    results: list[CloneGeoResultItem]

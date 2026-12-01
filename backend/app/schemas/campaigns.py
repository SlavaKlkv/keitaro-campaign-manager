"""Контракты API: campaigns."""

from pydantic import BaseModel, Field, field_validator, model_validator

from .health import CampaignHealthSummary
from .streams import StreamInfo


class CampaignSummary(BaseModel):
    """Элемент списка кампаний."""

    revision: str | None = None

    id: int
    name: str
    alias: str | None = None
    state: str | None = None
    domain_id: int | None = None
    domain: str | None = None
    group_id: int | None = None
    group: str | None = None
    traffic_source_id: int | None = None
    type: str | None = None
    cost_type: str | None = None
    keitaro_url: str | None = None


class CampaignCreateRequest(BaseModel):
    """Запрос на создание кампании с двумя потоками (Geo redirect + Offer)."""

    name: str = Field(min_length=1, max_length=120)
    country_code: str = Field(min_length=2, max_length=2, pattern="^[A-Za-z]{2}$")
    offer_id: int = Field(gt=0)
    domain_id: int = Field(gt=0)
    group_id: int = Field(gt=0)
    traffic_source_id: int = Field(gt=0)
    alias: str | None = Field(
        default=None,
        min_length=1,
        max_length=80,
        pattern="^[a-zA-Z0-9_-]+$",
    )

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        """Обрезает пробелы и запрещает пустое имя."""
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Название кампании не должно быть пустым")
        return cleaned

    @field_validator("country_code")
    @classmethod
    def normalize_country_code(cls, value: str) -> str:
        """Приводит двухбуквенный ISO-код страны к верхнему регистру."""
        return value.strip().upper()


class CampaignCreateResponse(BaseModel):
    """Результат создания кампании в Keitaro."""

    id: int
    name: str
    alias: str
    country_code: str
    offer_id: int
    domain_id: int
    group_id: int
    traffic_source_id: int
    streams_created: int
    tracking_url: str | None = None
    keitaro_url: str | None = None


class CampaignStreamsResponse(BaseModel):
    """Ответ с данными кампании, списком её потоков и статусом здоровья."""

    revision: str | None = None

    campaign: CampaignSummary
    streams: list[StreamInfo]
    health: CampaignHealthSummary | None = None


class CampaignStateUpdateResponse(BaseModel):
    """Ответ после включения или паузы кампании."""

    revision: str | None = None

    campaign_id: int
    state: str
    updated: bool = True


class CampaignUpdateRequest(BaseModel):
    """Запрос на обновление метаданных существующей кампании (PUT /campaigns/{id})."""

    name: str | None = Field(default=None, min_length=1, max_length=120)
    domain_id: int | None = Field(default=None, gt=0)
    group_id: int | None = Field(default=None, gt=0)
    traffic_source_id: int | None = Field(default=None, gt=0)
    cost_type: str | None = Field(default=None, pattern="^(CPC|CPM|CPA|RevShare)$")
    state: str | None = Field(default=None, pattern="^(active|disabled)$")

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str | None) -> str | None:
        """Обрезает пробелы и запрещает пустую строку."""
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Название кампании не должно быть пустым")
        return cleaned

    @model_validator(mode="after")
    def validate_any_field(self) -> CampaignUpdateRequest:
        """Проверяет, что передано хотя бы одно поле для обновления."""
        if all(
            v is None
            for v in (
                self.name,
                self.domain_id,
                self.group_id,
                self.traffic_source_id,
                self.cost_type,
                self.state,
            )
        ):
            raise ValueError("Укажите хотя бы одно поле для обновления кампании")
        return self

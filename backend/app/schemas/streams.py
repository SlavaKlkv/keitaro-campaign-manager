"""Контракты API: streams."""

from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from .validation import _normalize_country_list


class StreamOfferItem(BaseModel):
    """Оффер внутри потока Keitaro, обогащённый данными из справочника."""

    offer_id: int
    name: str
    share: int
    state: str = "active"
    country: list[str] = Field(default_factory=list)
    removed_externally: bool = False


class StreamFilterItem(BaseModel):
    """Фильтр потока Keitaro."""

    name: str
    mode: str | None = None
    payload: Any = None


class StreamInfo(BaseModel):
    """Информация о потоке кампании для редактора."""

    campaign_revision: str | None = None
    # Только в ответе PUT: False, если сохранение без фактических изменений.
    updated: bool | None = None

    id: int
    campaign_id: int
    name: str
    type: str | None = None
    position: int | None = None
    weight: int | None = None
    schema_name: str | None = Field(default=None, alias="schema")
    action_type: str | None = None
    action_payload: str | None = None
    state: str | None = None
    filters: list[StreamFilterItem] = Field(default_factory=list)
    offers: list[StreamOfferItem] = Field(default_factory=list)

    model_config = {"populate_by_name": True}


class StreamOfferShareInput(BaseModel):
    """Элемент обновления списка офферов потока."""

    offer_id: int = Field(gt=0)
    share: int = Field(ge=0, le=100)
    state: str = Field(default="active", pattern="^(active|disabled)$")


class UpdateStreamOffersRequest(BaseModel):
    """Запрос PUSH TO KT на обновление офферов потока."""

    offers: list[StreamOfferShareInput] = Field(min_length=1, max_length=100)

    @model_validator(mode="after")
    def validate_offers(self) -> UpdateStreamOffersRequest:
        """Проверяет отсутствие дубликатов offer_id и сумму долей активных офферов == 100%."""
        ids = [item.offer_id for item in self.offers]
        if len(ids) != len(set(ids)):
            raise ValueError("Список офферов не должен содержать дубликаты offer_id")
        active_shares = [item.share for item in self.offers if item.state == "active"]
        if not active_shares:
            raise ValueError("В потоке должен остаться хотя бы один активный оффер")
        total = sum(active_shares)
        if total != 100:
            raise ValueError(f"Сумма долей активных офферов должна быть 100% (сейчас {total}%)")
        return self


class UpdateStreamOffersResponse(BaseModel):
    """Ответ после успешного обновления офферов потока в Keitaro."""

    revision: str | None = None

    campaign_id: int
    stream_id: int
    offers: list[StreamOfferShareInput]
    updated: bool


class StreamReorderRequest(BaseModel):
    """Запрос на изменение порядка потоков (position) в кампании."""

    stream_ids: list[int] = Field(min_length=1, max_length=200)

    @model_validator(mode="after")
    def validate_unique_ids(self) -> StreamReorderRequest:
        """Проверяет отсутствие дубликатов stream_id."""
        if len(self.stream_ids) != len(set(self.stream_ids)):
            raise ValueError("Список потоков не должен содержать дубликаты ID")
        return self


class StreamReorderResponse(BaseModel):
    """Результат обновления порядка потоков кампании."""

    revision: str | None = None

    campaign_id: int
    stream_ids: list[int]
    updated: bool


class StreamStateUpdateResponse(BaseModel):
    """Ответ после включения или паузы потока."""

    revision: str | None = None

    campaign_id: int
    stream_id: int
    state: str
    updated: bool = True


class StreamCreateRequest(BaseModel):
    """Запрос на создание нового потока в кампании."""

    campaign_id: int = Field(gt=0)
    name: str = Field(min_length=1, max_length=120)
    stream_type: Literal["geo_redirect", "offers"]
    country_codes: list[str] = Field(default_factory=list)
    redirect_url: str | None = Field(default=None, max_length=500)
    offer_id: int | None = Field(default=None, gt=0)
    position: int | None = Field(default=None, ge=1, le=500)

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        """Обрезает пробелы и запрещает пустое имя потока."""
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Название потока не должно быть пустым")
        return cleaned

    @field_validator("country_codes")
    @classmethod
    def normalize_countries(cls, values: list[str]) -> list[str]:
        """Нормализует список GEO-кодов."""
        return _normalize_country_list(values)

    @field_validator("redirect_url")
    @classmethod
    def validate_redirect_url(cls, value: str | None) -> str | None:
        """Проверяет URL редиректа, если он задан."""
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            return None
        if not (cleaned.startswith("http://") or cleaned.startswith("https://")):
            raise ValueError("URL редиректа должен начинаться с http:// или https://")
        return cleaned

    @model_validator(mode="after")
    def validate_by_type(self) -> StreamCreateRequest:
        """Проверяет обязательные поля в зависимости от типа потока."""
        if self.stream_type == "geo_redirect" and not self.country_codes:
            raise ValueError("Для Geo-потока укажите хотя бы один код страны (например, DE)")
        if self.stream_type == "offers" and self.offer_id is None:
            raise ValueError("Для потока с офферами укажите offer_id")
        return self


class StreamUpdateRequest(BaseModel):
    """Запрос на обновление названия, GEO-фильтра и URL редиректа потока."""

    name: str | None = Field(default=None, min_length=1, max_length=120)
    country_codes: list[str] | None = None
    redirect_url: str | None = Field(default=None, max_length=500)

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str | None) -> str | None:
        """Обрезает пробелы и запрещает пустое имя потока."""
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Название потока не должно быть пустым")
        return cleaned

    @field_validator("country_codes")
    @classmethod
    def normalize_countries(cls, values: list[str] | None) -> list[str] | None:
        """Нормализует список GEO-кодов, если он передан."""
        if values is None:
            return None
        return _normalize_country_list(values)

    @field_validator("redirect_url")
    @classmethod
    def validate_redirect_url(cls, value: str | None) -> str | None:
        """Проверяет URL редиректа, если он задан."""
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("URL редиректа не должен быть пустым")
        if not (cleaned.startswith("http://") or cleaned.startswith("https://")):
            raise ValueError("URL редиректа должен начинаться с http:// или https://")
        return cleaned

    @model_validator(mode="after")
    def validate_any_field(self) -> StreamUpdateRequest:
        """Проверяет, что передано хотя бы одно поле для обновления."""
        if self.name is None and self.country_codes is None and self.redirect_url is None:
            raise ValueError("Укажите хотя бы одно поле для обновления потока")
        return self

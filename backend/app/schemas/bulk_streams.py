"""Контракты API: bulk_streams."""

from pydantic import BaseModel, Field, field_validator, model_validator

from .validation import _normalize_country_list
from .versions import VersionedPreview, VersionedRequest


class BulkStreamUpdateRequest(VersionedRequest):
    """Запрос массового обновления URL редиректа и/или GEO-фильтров потоков."""

    campaign_ids: list[int] = Field(min_length=1, max_length=100)
    redirect_url: str | None = Field(default=None, max_length=500)
    add_countries: list[str] = Field(default_factory=list)
    remove_countries: list[str] = Field(default_factory=list)

    @field_validator("redirect_url")
    @classmethod
    def clean_redirect_url(cls, value: str | None) -> str | None:
        """Проверяет схему http:// или https:// у нового URL редиректа."""
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            return None
        if not (cleaned.startswith("http://") or cleaned.startswith("https://")):
            raise ValueError("URL редиректа должен начинаться с http:// или https://")
        return cleaned

    @field_validator("add_countries", "remove_countries")
    @classmethod
    def normalize_countries(cls, value: list[str]) -> list[str]:
        """Нормализует списки GEO-кодов для добавления или удаления."""
        return _normalize_country_list([item for item in value if item.strip()])

    @model_validator(mode="after")
    def validate_has_changes(self) -> BulkStreamUpdateRequest:
        """Проверяет, что задано хотя бы одно изменение для потоков."""
        if not self.redirect_url and not self.add_countries and not self.remove_countries:
            raise ValueError("Укажите новый URL редиректа и/или страны для добавления/удаления")
        return self


class BulkStreamUpdateItem(BaseModel):
    """Строка предпросмотра или применения массового обновления потока."""

    campaign_id: int
    campaign_name: str
    stream_id: int
    stream_name: str
    schema_name: str | None = None
    old_redirect_url: str | None = None
    new_redirect_url: str | None = None
    old_countries: list[str] = Field(default_factory=list)
    new_countries: list[str] = Field(default_factory=list)
    status: str = "pending"
    error: str | None = None


class BulkStreamUpdatePreviewResponse(VersionedPreview):
    """Предпросмотр массового обновления фильтров GEO и URL редиректа."""

    affected_streams: list[BulkStreamUpdateItem]


class BulkStreamUpdateApplyResponse(BaseModel):
    """Итог применения массового обновления фильтров GEO и URL редиректа."""

    total: int
    succeeded: int
    failed: int
    results: list[BulkStreamUpdateItem]

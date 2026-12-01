"""Условия оптимистической записи и версии снимка предпросмотра."""

from pydantic import BaseModel, Field


class VersionedRequest(BaseModel):
    expected_versions: dict[int, str] = Field(default_factory=dict, description="Версии кампаний из предпросмотра")


class VersionedPreview(BaseModel):
    versions: dict[int, str] = Field(
        default_factory=dict, description="Версии конфигураций при построении предпросмотра"
    )

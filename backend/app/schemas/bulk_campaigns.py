"""Контракты API: bulk_campaigns."""

from typing import Literal

from pydantic import BaseModel, Field, model_validator

from .versions import VersionedPreview, VersionedRequest


class BulkCampaignStateRequest(VersionedRequest):
    """Запрос на массовое включение или паузу кампаний."""

    campaign_ids: list[int] = Field(min_length=1, max_length=200)
    action: Literal["enable", "disable"]


class BulkCampaignStateItem(BaseModel):
    """Результат массовой смены статуса одной кампании."""

    campaign_id: int
    campaign_name: str | None = None
    status: str
    state: str | None = None
    error: str | None = None


class BulkCampaignStateResponse(BaseModel):
    """Итог массового включения/паузы кампаний."""

    action: str
    total: int
    succeeded: int
    failed: int
    results: list[BulkCampaignStateItem]


class BulkDomainSwapRequest(VersionedRequest):
    """Запрос предпросмотра или применения массовой замены домена."""

    source_domain_id: int = Field(gt=0)
    target_domain_id: int = Field(gt=0)
    campaign_ids: list[int] | None = None

    @model_validator(mode="after")
    def validate_distinct_domains(self) -> BulkDomainSwapRequest:
        """Запрещает замену домена на тот же самый."""
        if self.source_domain_id == self.target_domain_id:
            raise ValueError("Целевой домен должен отличаться от исходного")
        return self


class BulkDomainSwapItem(BaseModel):
    """Строка предпросмотра или результата замены домена для одной кампании."""

    campaign_id: int
    campaign_name: str
    old_domain_id: int | None = None
    old_domain_name: str | None = None
    new_domain_id: int
    new_domain_name: str
    status: str = "pending"
    error: str | None = None


class BulkDomainSwapPreviewResponse(VersionedPreview):
    """Предпросмотр массовой замены домена."""

    source_domain_id: int
    target_domain_id: int
    target_domain_name: str
    affected_campaigns: list[BulkDomainSwapItem]


class BulkDomainSwapApplyResponse(BaseModel):
    """Итог применения массовой замены домена."""

    source_domain_id: int
    target_domain_id: int
    target_domain_name: str
    total: int
    succeeded: int
    failed: int
    results: list[BulkDomainSwapItem]

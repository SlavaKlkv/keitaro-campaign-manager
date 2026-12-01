"""Контракты API: bulk_offers."""

from typing import Any

from pydantic import BaseModel, Field, model_validator

from .versions import VersionedPreview, VersionedRequest


class BulkOfferReplaceRequest(VersionedRequest):
    """Запрос предпросмотра или применения массовой замены/отключения оффера."""

    source_offer_id: int = Field(gt=0)
    target_offer_id: int | None = Field(default=None, gt=0)
    campaign_ids: list[int] | None = None

    @model_validator(mode="after")
    def validate_distinct_offers(self) -> BulkOfferReplaceRequest:
        if self.target_offer_id is not None and self.target_offer_id == self.source_offer_id:
            raise ValueError("Целевой оффер должен отличаться от заменяемого")
        return self


class BulkReplaceStreamPreview(BaseModel):
    """Предпросмотр изменений одного потока при массовой замене оффера."""

    campaign_id: int
    campaign_name: str
    stream_id: int
    stream_name: str
    before: list[dict[str, Any]]
    after: list[dict[str, Any]]
    diff: list[dict[str, Any]]


class BulkReplaceStreamSkipped(BaseModel):
    """Поток, пропущенный при массовой замене (например, единственный активный оффер при отключении)."""

    campaign_id: int
    campaign_name: str
    stream_id: int
    stream_name: str
    reason: str


class BulkOfferReplacePreviewResponse(VersionedPreview):
    """Предпросмотр массовой замены/отключения оффера."""

    source_offer_id: int
    target_offer_id: int | None
    affected_streams: list[BulkReplaceStreamPreview]
    skipped_streams: list[BulkReplaceStreamSkipped]


class BulkOfferReplaceApplyResult(BaseModel):
    """Результат обновления одного потока в ходе массовой замены."""

    campaign_id: int
    campaign_name: str
    stream_id: int
    stream_name: str
    status: str
    error: str | None = None


class BulkOfferReplaceApplyResponse(BaseModel):
    """Итог применения массовой замены/отключения оффера."""

    source_offer_id: int
    target_offer_id: int | None
    total_streams: int
    succeeded: int
    failed: int
    results: list[BulkOfferReplaceApplyResult]
    skipped_streams: list[BulkReplaceStreamSkipped]

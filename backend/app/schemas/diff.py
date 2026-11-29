"""Контракты API: diff."""

from typing import Any, Literal

from pydantic import BaseModel, Field, model_validator

from .versions import VersionedPreview, VersionedRequest


class CampaignDiffRequest(VersionedRequest):
    """Запрос сравнения эталонной кампании с целевыми кампаниями (Drift Check)."""

    reference_campaign_id: int = Field(gt=0)
    target_campaign_ids: list[int] = Field(min_length=1, max_length=50)

    @model_validator(mode="after")
    def validate_targets(self) -> CampaignDiffRequest:
        """Удаляет эталон из целевых ID, если он туда попал, и проверяет непустой список."""
        cleaned = [cid for cid in dict.fromkeys(self.target_campaign_ids) if cid != self.reference_campaign_id]
        if not cleaned:
            raise ValueError("Выберите хотя бы одну целевую кампанию, отличную от эталонной")
        self.target_campaign_ids = cleaned
        return self


class StreamDriftItem(BaseModel):
    """Описание расхождения по одному потоку между эталонной и целевой кампаниями."""

    stream_index: int
    stream_name: str
    status: Literal["in_sync", "drift", "missing_in_target", "extra_in_target"]
    details: str
    offer_diff: list[dict[str, Any]] = Field(default_factory=list)


class CampaignDiffTargetResult(BaseModel):
    """Результат сравнения одной целевой кампании с эталоном."""

    campaign_id: int
    campaign_name: str
    in_sync: bool
    differences: list[StreamDriftItem]


class CampaignDiffResponse(VersionedPreview):
    """Итоговый отчёт Campaign Diff / Drift Check."""

    reference_campaign_id: int
    reference_campaign_name: str
    targets: list[CampaignDiffTargetResult]


class CampaignDiffAlignItem(BaseModel):
    """Результат выравнивания одной целевой кампании по эталону."""

    campaign_id: int
    campaign_name: str
    updated_streams: int
    status: str
    error: str | None = None


class CampaignDiffAlignResponse(BaseModel):
    """Итог выравнивания целевых кампаний по эталону."""

    reference_campaign_id: int
    total: int
    succeeded: int
    failed: int
    results: list[CampaignDiffAlignItem]

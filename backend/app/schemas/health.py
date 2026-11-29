"""Контракты API: health."""

from pydantic import BaseModel, Field


class HealthIssue(BaseModel):
    """Проблема, выявленная аудитом здоровья кампании."""

    code: str
    severity: str
    stream_id: int | None = None
    message: str


class CampaignHealthSummary(BaseModel):
    """Итог аудита здоровья кампании."""

    status: str
    issues: list[HealthIssue] = Field(default_factory=list)


class HealthNotifyCampaignPreview(BaseModel):
    """Сводка проблем одной кампании в отчёте мониторинга."""

    campaign_id: int
    campaign_name: str
    status: str
    issues: list[str]


class HealthNotifyResponse(BaseModel):
    """Результат проверки здоровья кампаний и отправки уведомлений."""

    checked_campaigns: int
    unhealthy_campaigns: int
    delivered_channels: list[str] = Field(default_factory=list)
    errors: list[str] = Field(default_factory=list)
    issues_preview: list[HealthNotifyCampaignPreview] = Field(default_factory=list)

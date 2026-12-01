"""Контракты API: catalogs."""

from datetime import datetime

from pydantic import BaseModel, Field


class DomainItem(BaseModel):
    """Краткое описание домена из Keitaro."""

    id: int
    name: str
    status: str | None = None
    is_ssl: bool | None = None
    state: str | None = None


class GroupItem(BaseModel):
    """Группа кампаний из Keitaro."""

    id: int
    name: str
    type: str | None = None


class TrafficSourceItem(BaseModel):
    """Источник трафика из Keitaro."""

    id: int
    name: str
    template_name: str | None = None
    state: str | None = None


class OfferItem(BaseModel):
    """Оффер из каталога Keitaro."""

    id: int
    name: str
    group_id: int | None = None
    group: str | None = None
    state: str | None = None
    country: list[str] = Field(default_factory=list)


class OfferDetailResponse(BaseModel):
    """Детальная карточка оффера из Keitaro (GET /offers/{id})."""

    id: int
    name: str
    group_id: int | None = None
    group: str | None = None
    state: str | None = None
    country: list[str] = Field(default_factory=list)
    offer_type: str | None = None
    action_type: str | None = None
    action_payload: str | None = None
    affiliate_network_id: int | None = None
    payout_value: float | None = None
    payout_currency: str | None = None
    payout_type: str | None = None
    notes: str | None = None


class MetaResponse(BaseModel):
    """Справочники Keitaro для форм создания кампаний и редактора."""

    domains: list[DomainItem]
    groups: list[GroupItem]
    traffic_sources: list[TrafficSourceItem]
    offers: list[OfferItem]
    keitaro_base_url: str
    defaults: dict[str, int | None]
    campaign_name_prefix: str = ""
    demo_mode: bool = False
    cached: bool = False
    cached_at: datetime | None = None


class KeitaroProfileInfo(BaseModel):
    """Описание настроенного профиля трекера Keitaro (без секретных ключей)."""

    id: str
    name: str
    base_url: str
    demo_mode: bool = False
    is_default: bool = False


class OfferUsageStreamItem(BaseModel):
    """Сведение об использовании оффера в конкретном потоке кампании."""

    campaign_id: int
    campaign_name: str
    campaign_state: str | None = None
    stream_id: int
    stream_name: str
    stream_state: str | None = None
    share: int
    offer_state: str = "active"


class OfferUsageResponse(BaseModel):
    """Ответ инспектора оффера («Где используется оффер»)."""

    offer: OfferItem
    total_campaigns: int
    total_streams: int
    usages: list[OfferUsageStreamItem]

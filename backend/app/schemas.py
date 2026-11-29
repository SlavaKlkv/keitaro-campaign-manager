"""Pydantic-схемы запросов и ответов API."""

from datetime import datetime
import json
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator, model_validator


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


class CampaignSummary(BaseModel):
    """Элемент списка кампаний."""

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


class CampaignStreamsResponse(BaseModel):
    """Ответ с данными кампании, списком её потоков и статусом здоровья."""

    campaign: CampaignSummary
    streams: list[StreamInfo]
    health: CampaignHealthSummary | None = None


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

    campaign_id: int
    stream_id: int
    offers: list[StreamOfferShareInput]
    updated: bool


class OperationLogItem(BaseModel):
    """Запись журнала операций."""

    id: int
    operation: str
    resource_type: str
    resource_id: int | None
    summary: str
    status: str
    actor: str | None = None
    details: dict[str, Any] | None = None
    created_at: datetime


class CampaignTemplateCreateRequest(BaseModel):
    """Запрос на сохранение шаблона кампании или пресета сплита офферов."""

    name: str = Field(min_length=1, max_length=120)
    kind: Literal["campaign", "split"]
    payload: dict[str, Any]

    @field_validator("name")
    @classmethod
    def validate_template_name(cls, value: str) -> str:
        """Обрезает пробелы и запрещает пустое название шаблона."""
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Название шаблона не должно быть пустым")
        return cleaned

    @field_validator("payload")
    @classmethod
    def validate_payload_size(cls, value: dict[str, Any]) -> dict[str, Any]:
        """Ограничивает размер payload шаблона до 64 КБ для защиты БД."""
        encoded = json.dumps(value, ensure_ascii=False).encode("utf-8")
        if len(encoded) > 65536:
            raise ValueError("Размер payload шаблона превышает 64 КБ")
        return value


class CampaignTemplateItem(BaseModel):
    """Сохранённый шаблон настроек кампании или пресет сплита."""

    id: int
    name: str
    kind: Literal["campaign", "split"]
    payload: dict[str, Any]
    created_at: datetime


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

    campaign_id: int
    stream_ids: list[int]
    updated: bool


# --- Массовые операции (Этап 8) ---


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


class CloneGeosRequest(BaseModel):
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


class BulkOfferReplaceRequest(BaseModel):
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


class BulkOfferReplacePreviewResponse(BaseModel):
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


# --- Расширенное управление кампаниями, потоками и офферами (Этап 8) ---


def _normalize_country_list(values: list[str]) -> list[str]:
    """Нормализует список двухбуквенных ISO-кодов стран без дубликатов."""
    cleaned: list[str] = []
    seen: set[str] = set()
    for val in values:
        code = val.strip().upper()
        if len(code) != 2 or not code.isalpha():
            raise ValueError(f"Некорректный GEO-код '{val}': требуется 2 латинские буквы")
        if code not in seen:
            seen.add(code)
            cleaned.append(code)
    return cleaned


class CampaignStateUpdateResponse(BaseModel):
    """Ответ после включения или паузы кампании."""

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


class StreamStateUpdateResponse(BaseModel):
    """Ответ после включения или паузы потока."""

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


class BulkCampaignStateRequest(BaseModel):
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


class BulkDomainSwapRequest(BaseModel):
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


class BulkDomainSwapPreviewResponse(BaseModel):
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


class BulkCampaignCleanupRequest(BaseModel):
    """Запрос предпросмотра или удаления тестовых кампаний по префиксу имени."""

    prefix: str = Field(min_length=1, max_length=60)
    campaign_ids: list[int] | None = None

    @field_validator("prefix")
    @classmethod
    def validate_prefix(cls, value: str) -> str:
        """Обрезает пробелы и требует непустой префикс во избежание удаления всех кампаний."""
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Укажите непустой префикс имени кампаний")
        return cleaned


class BulkCampaignCleanupItem(BaseModel):
    """Элемент списка кампаний для массовой уборки по префиксу."""

    campaign_id: int
    campaign_name: str
    state: str | None = None
    group: str | None = None
    status: str = "pending"
    error: str | None = None


class BulkCampaignCleanupPreviewResponse(BaseModel):
    """Предпросмотр массового удаления кампаний по префиксу."""

    prefix: str
    matched_campaigns: list[BulkCampaignCleanupItem]


class BulkCampaignCleanupApplyResponse(BaseModel):
    """Итог массового удаления кампаний по префиксу."""

    prefix: str
    total: int
    succeeded: int
    failed: int
    results: list[BulkCampaignCleanupItem]


class CampaignDiffRequest(BaseModel):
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


class CampaignDiffResponse(BaseModel):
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


class BulkStreamUpdateRequest(BaseModel):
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


class BulkStreamUpdatePreviewResponse(BaseModel):
    """Предпросмотр массового обновления фильтров GEO и URL редиректа."""

    affected_streams: list[BulkStreamUpdateItem]


class BulkStreamUpdateApplyResponse(BaseModel):
    """Итог применения массового обновления фильтров GEO и URL редиректа."""

    total: int
    succeeded: int
    failed: int
    results: list[BulkStreamUpdateItem]


class KeitaroProfileInfo(BaseModel):
    """Описание настроенного профиля трекера Keitaro (без секретных ключей)."""

    id: str
    name: str
    base_url: str
    demo_mode: bool = False
    is_default: bool = False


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

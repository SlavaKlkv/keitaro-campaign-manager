"""Общие операции работы с Keitaro API, преобразования сущностей и утилиты безопасности."""

import asyncio
from collections.abc import Coroutine, Sequence
import logging
from typing import Any

from app.keitaro import KeitaroClientProtocol, KeitaroError
from app.keitaro_helpers import build_keitaro_campaign_url, extract_rows
from app.schemas import CampaignSummary, StreamFilterItem, StreamInfo, StreamOfferItem

logger = logging.getLogger(__name__)

_CSV_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def safe_int(value: Any, default: int | None = None) -> int | None:
    """Безопасно преобразует значение к int или возвращает default."""
    if value is None or isinstance(value, bool):
        return default
    if isinstance(value, int):
        return value
    text = str(value).strip()
    if not text:
        return default
    try:
        return int(text)
    except ValueError:
        return default


def parse_optional_int(value: Any) -> int | None:
    """Безопасно преобразует значение в int или возвращает None."""
    return safe_int(value, None)


def parse_optional_float(value: Any) -> float | None:
    """Безопасно преобразует значение в float или возвращает None."""
    if value is None or isinstance(value, bool) or str(value).strip() == "":
        return None
    try:
        return float(value)
    except TypeError, ValueError:
        return None


async def gather_bounded[T](coros: Sequence[Coroutine[Any, Any, T]], limit: int = 8) -> list[T]:
    """Выполняет корутины параллельно с ограничением конкурентности, сохраняя исходный порядок."""
    if not coros:
        return []
    semaphore = asyncio.Semaphore(max(1, limit))

    async def _run(coro: Coroutine[Any, Any, T]) -> T:
        async with semaphore:
            return await coro

    tasks = [asyncio.create_task(_run(c)) for c in coros]
    try:
        return list(await asyncio.gather(*tasks))
    except BaseException:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        raise
    finally:
        for coro in coros:
            coro.close()


async def fetch_all_campaigns(
    client: KeitaroClientProtocol,
    *,
    page_size: int = 500,
    max_campaigns: int = 2500,
) -> list[dict[str, Any]]:
    """Постранично загружает все не-удалённые кампании из Keitaro с защитой от зацикливания."""
    collected: list[dict[str, Any]] = []
    seen_ids: set[int] = set()
    offset = 0

    while len(collected) < max_campaigns:
        raw = await client.list_campaigns(limit=page_size, offset=offset)
        rows = extract_rows(raw)
        if not rows:
            break

        added_in_page = 0
        for row in rows:
            cid = safe_int(row.get("id"))
            if cid is None or cid in seen_ids:
                continue
            seen_ids.add(cid)
            added_in_page += 1
            if row.get("state") != "deleted":
                collected.append(row)
                if len(collected) >= max_campaigns:
                    break

        if len(rows) < page_size or added_in_page == 0:
            break
        offset += page_size

    return collected


async def rollback_created_campaign(client: KeitaroClientProtocol, campaign_id: int) -> None:
    """Откатывает частично созданную кампанию через DELETE, с fallback на disable."""
    try:
        await client.delete_campaign(campaign_id)
    except KeitaroError as del_exc:
        logger.warning(
            "Не удалось удалить кампанию #%d при откате (%s); пробуем отключить",
            campaign_id,
            del_exc.message,
        )
        try:
            await client.disable_campaign(campaign_id)
        except KeitaroError as dis_exc:
            logger.warning(
                "Не удалось отключить кампанию #%d при откате: %s",
                campaign_id,
                dis_exc.message,
            )


async def create_standard_campaign_with_streams(
    client: KeitaroClientProtocol,
    *,
    name: str,
    alias: str,
    country_code: str,
    offer_id: int,
    domain_id: int,
    group_id: int,
    traffic_source_id: int,
    safe_redirect_url: str,
) -> tuple[dict[str, Any], int]:
    """Создаёт кампанию (position/CPC) и 2 потока: Geo→redirect и Offer 100%.

    При ошибке после создания кампании выполняет откат через
    :func:`rollback_created_campaign` и пробрасывает исходное исключение.
    """
    campaign_id: int | None = None
    try:
        created: dict[str, Any] = await client.create_campaign(
            {
                "name": name,
                "alias": alias,
                "type": "position",
                "cost_type": "CPC",
                "domain_id": domain_id,
                "group_id": group_id,
                "traffic_source_id": traffic_source_id,
                "state": "active",
            }
        )
        campaign_id = int(created["id"])

        await client.create_stream(
            {
                "campaign_id": campaign_id,
                "name": f"Geo {country_code}",
                "type": "regular",
                "position": 1,
                "schema": "redirect",
                "action_type": "http",
                "action_payload": safe_redirect_url,
                "state": "active",
                "filters": [
                    {
                        "name": "country",
                        "mode": "accept",
                        "payload": [country_code],
                    }
                ],
            }
        )

        await client.create_stream(
            {
                "campaign_id": campaign_id,
                "name": "Офферы",
                "type": "default",
                "position": 2,
                "schema": "landings",
                "action_type": "do_nothing",
                "state": "active",
                "offers": [
                    {
                        "offer_id": offer_id,
                        "share": 100,
                        "state": "active",
                    }
                ],
            }
        )
        return created, campaign_id
    except KeitaroError, KeyError, TypeError, ValueError:
        if campaign_id is not None:
            await rollback_created_campaign(client, campaign_id)
        raise


def find_catalog_row(rows: list[dict[str, Any]], entity_id: int | str) -> dict[str, Any] | None:
    """Ищет строку справочника Keitaro по id (сравнение через str)."""
    needle = str(entity_id)
    return next((row for row in rows if str(row.get("id")) == needle), None)


def apply_campaign_name_prefix(name: str, prefix: str) -> str:
    """Добавляет префикс к имени кампании из CAMPAIGN_NAME_PREFIX, если его ещё нет."""
    clean_name = name.strip()
    if not prefix or not prefix.strip():
        return clean_name
    if clean_name.startswith(prefix):
        return clean_name
    return f"{prefix}{clean_name}"


def build_stream_info(
    row: dict[str, Any],
    campaign_id: int,
    offer_catalog: dict[int, dict[str, Any]],
) -> StreamInfo:
    """Преобразует словарь потока Keitaro в схему StreamInfo."""
    stream_id = int(row["id"])
    raw_filters_val = row.get("filters")
    raw_filters: list[Any] = raw_filters_val if isinstance(raw_filters_val, list) else []
    filters = [
        StreamFilterItem(
            name=str(f.get("name", "")),
            mode=f.get("mode"),
            payload=f.get("payload"),
        )
        for f in raw_filters
        if isinstance(f, dict)
    ]

    raw_offers_val = row.get("offers")
    raw_offers: list[Any] = raw_offers_val if isinstance(raw_offers_val, list) else []
    offers: list[StreamOfferItem] = []
    for item in raw_offers:
        if not isinstance(item, dict):
            continue
        oid = safe_int(item.get("offer_id"))
        if oid is None:
            continue
        catalog_entry = offer_catalog.get(oid, {})
        offer_name = str(catalog_entry.get("name") or item.get("name") or f"Offer #{oid}")
        raw_country = catalog_entry.get("country")
        offers.append(
            StreamOfferItem(
                offer_id=oid,
                name=offer_name,
                share=safe_int(item.get("share"), 0) or 0,
                state=str(item.get("state") or "active"),
                country=[str(c) for c in raw_country] if isinstance(raw_country, list) else [],
                removed_externally=False,
            )
        )

    return StreamInfo(
        id=stream_id,
        campaign_id=safe_int(row.get("campaign_id"), campaign_id) or campaign_id,
        name=str(row.get("name") or f"Stream #{stream_id}"),
        type=row.get("type"),
        position=safe_int(row.get("position")),
        weight=safe_int(row.get("weight")),
        schema=row.get("schema"),
        action_type=row.get("action_type"),
        action_payload=row.get("action_payload"),
        state=row.get("state"),
        filters=filters,
        offers=offers,
    )


def to_campaign_summary(row: dict[str, Any], base_url: str | None) -> CampaignSummary:
    """Преобразует словарь кампании Keitaro в схему CampaignSummary."""
    cid = int(row["id"])
    return CampaignSummary(
        id=cid,
        name=str(row.get("name", f"Campaign #{cid}")),
        alias=row.get("alias"),
        state=row.get("state"),
        domain_id=safe_int(row.get("domain_id")),
        domain=row.get("domain"),
        group_id=safe_int(row.get("group_id")),
        group=row.get("group"),
        traffic_source_id=safe_int(row.get("traffic_source_id")),
        type=row.get("type"),
        cost_type=row.get("cost_type"),
        keitaro_url=build_keitaro_campaign_url(base_url, cid),
    )


def extract_country_codes(stream: dict[str, Any]) -> list[str]:
    """Извлекает список двухбуквенных кодов стран из фильтра country потока."""
    raw_filters = stream.get("filters")
    if not isinstance(raw_filters, list):
        return []
    for flt in raw_filters:
        if isinstance(flt, dict) and flt.get("name") == "country":
            payload = flt.get("payload")
            if isinstance(payload, list):
                return [str(c).strip().upper() for c in payload if str(c).strip()]
    return []


def normalize_stream_offers(
    stream: dict[str, Any],
    offer_catalog: dict[int, dict[str, Any]],
) -> list[dict[str, Any]]:
    """Нормализует массив офферов потока для сравнения и формирования diff."""
    raw = stream.get("offers")
    if not isinstance(raw, list):
        return []
    result: list[dict[str, Any]] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        oid = safe_int(item.get("offer_id"))
        if oid is None:
            continue
        result.append(
            {
                "offer_id": oid,
                "name": str(offer_catalog.get(oid, {}).get("name") or item.get("name") or f"Offer #{oid}"),
                "share": safe_int(item.get("share"), 0) or 0,
                "state": str(item.get("state") or "active"),
            }
        )
    return result


def build_updated_country_filters(
    stream: dict[str, Any],
    country_codes: list[str],
) -> list[dict[str, Any]]:
    """Обновляет фильтр country в списке фильтров потока, сохраняя остальные фильтры и режим."""
    raw_filters = stream.get("filters")
    current_filters: list[dict[str, Any]] = [
        dict(f) for f in (raw_filters if isinstance(raw_filters, list) else []) if isinstance(f, dict)
    ]
    other_filters = [f for f in current_filters if f.get("name") != "country"]
    if country_codes:
        existing_country = next((f for f in current_filters if f.get("name") == "country"), None)
        mode = str(existing_country.get("mode") or "accept") if existing_country else "accept"
        other_filters.insert(0, {"name": "country", "mode": mode, "payload": list(country_codes)})
    return other_filters


def sanitize_csv_cell(value: object) -> str:
    """Нейтрализует CSV Formula Injection для строковых ячеек, начинающихся с опасных символов."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return str(value)
    if isinstance(value, (int, float)):
        return str(value)
    text = str(value)
    if text and text[0] in _CSV_FORMULA_PREFIXES:
        return f"'{text}"
    return text


def escape_like(value: str) -> str:
    """Экранирует спецсимволы LIKE (\\, %, _) для безопасного поиска по подстроке."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")

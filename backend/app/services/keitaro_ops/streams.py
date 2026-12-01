"""Преобразования потоков Keitaro и работа с geo-фильтрами."""

from typing import Any

from app.schemas import StreamFilterItem, StreamInfo, StreamOfferItem
from app.services.keitaro_ops.primitives import safe_int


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

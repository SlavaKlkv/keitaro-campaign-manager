"""Операции и преобразования кампаний Keitaro."""

import logging
from typing import Any

from app.keitaro import KeitaroClientProtocol, KeitaroError
from app.keitaro_helpers import build_keitaro_campaign_url, extract_rows
from app.schemas import CampaignSummary
from app.services.keitaro_ops.primitives import safe_int

logger = logging.getLogger(__name__)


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

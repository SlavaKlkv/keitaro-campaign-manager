"""Роутер операций с офферами Keitaro (/api/v1/offers)."""

import asyncio
from typing import Any

from fastapi import APIRouter, Depends, HTTPException

from app.deps import get_keitaro_client
from app.keitaro import KeitaroClient, KeitaroError
from app.keitaro_helpers import extract_rows
from app.schemas import OfferDetailResponse, OfferItem, OfferUsageResponse, OfferUsageStreamItem

router = APIRouter(prefix="/offers", tags=["offers"])


def _parse_optional_int(value: Any) -> int | None:
    """Безопасно преобразует значение в int или возвращает None."""
    if value is None or str(value).strip() == "":
        return None
    try:
        return int(value)
    except TypeError, ValueError:
        return None


def _parse_optional_float(value: Any) -> float | None:
    """Безопасно преобразует значение в float или возвращает None."""
    if value is None or str(value).strip() == "":
        return None
    try:
        return float(value)
    except TypeError, ValueError:
        return None


@router.get("/{id}", response_model=OfferDetailResponse)
async def get_offer_detail(
    id: int,  # noqa: A002
    client: KeitaroClient = Depends(get_keitaro_client),
) -> OfferDetailResponse:
    """Возвращает детальную информацию об оффере по ID из Keitaro."""
    offer_id = id
    try:
        raw = await client.get_offer(offer_id)
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    if not isinstance(raw, dict) or raw.get("id") is None:
        raise HTTPException(status_code=404, detail=f"Оффер #{offer_id} не найден")

    raw_countries = raw.get("country")
    countries = [str(c) for c in raw_countries] if isinstance(raw_countries, list) else []

    return OfferDetailResponse(
        id=int(raw["id"]),
        name=str(raw.get("name", f"Offer #{raw['id']}")),
        group_id=_parse_optional_int(raw.get("group_id")),
        group=str(raw["group"]) if raw.get("group") is not None else None,
        state=str(raw["state"]) if raw.get("state") is not None else None,
        country=countries,
        offer_type=str(raw["offer_type"]) if raw.get("offer_type") is not None else None,
        action_type=str(raw["action_type"]) if raw.get("action_type") is not None else None,
        action_payload=str(raw["action_payload"]) if raw.get("action_payload") is not None else None,
        affiliate_network_id=_parse_optional_int(raw.get("affiliate_network_id")),
        payout_value=_parse_optional_float(raw.get("payout_value")),
        payout_currency=str(raw["payout_currency"]) if raw.get("payout_currency") is not None else None,
        payout_type=str(raw["payout_type"]) if raw.get("payout_type") is not None else None,
        notes=str(raw["notes"]) if raw.get("notes") is not None else None,
    )


@router.get("/{id}/usage", response_model=OfferUsageResponse)
async def get_offer_usage(
    id: int,  # noqa: A002
    client: KeitaroClient = Depends(get_keitaro_client),
) -> OfferUsageResponse:
    """Возвращает список всех кампаний и потоков, где используется указанный оффер."""
    offer_id = id
    try:
        campaigns_raw, offers_raw = await asyncio.gather(
            client.list_campaigns(limit=500, offset=0),
            client.list_offers(),
        )
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    offer_row = next((r for r in extract_rows(offers_raw) if int(r.get("id", -1)) == offer_id), None)
    if offer_row is None:
        try:
            single_offer = await client.get_offer(offer_id)
            if isinstance(single_offer, dict) and single_offer.get("id") is not None:
                offer_row = single_offer
        except KeitaroError as exc:
            if exc.upstream_status == 404:
                raise HTTPException(status_code=404, detail=f"Оффер #{offer_id} не найден") from exc
            raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    if offer_row is None:
        raise HTTPException(status_code=404, detail=f"Оффер #{offer_id} не найден")

    raw_country = offer_row.get("country")
    offer_item = OfferItem(
        id=int(offer_row["id"]),
        name=str(offer_row.get("name") or f"Offer #{offer_id}"),
        group_id=int(offer_row["group_id"]) if offer_row.get("group_id") is not None else None,
        group=offer_row.get("group"),
        state=offer_row.get("state"),
        country=[str(c) for c in raw_country] if isinstance(raw_country, list) else [],
    )

    campaigns = [r for r in extract_rows(campaigns_raw) if r.get("id") is not None and r.get("state") != "deleted"]
    semaphore = asyncio.Semaphore(10)

    async def _fetch_streams(cid: int) -> tuple[int, list[dict[str, Any]]]:
        async with semaphore:
            try:
                rows = await client.list_campaign_streams(cid)
                return cid, extract_rows(rows)
            except KeitaroError:
                return cid, []

    fetched = await asyncio.gather(*(_fetch_streams(int(c["id"])) for c in campaigns))
    streams_by_cid = dict(fetched)

    usages: list[OfferUsageStreamItem] = []
    seen_campaigns: set[int] = set()
    for cmp_row in campaigns:
        cid = int(cmp_row["id"])
        cname = str(cmp_row.get("name") or f"Campaign #{cid}")
        cstate = cmp_row.get("state")
        for stream in streams_by_cid.get(cid, []):
            if stream.get("id") is None:
                continue
            raw_offers_val = stream.get("offers")
            raw_offers: list[Any] = raw_offers_val if isinstance(raw_offers_val, list) else []
            for item in raw_offers:
                if not isinstance(item, dict) or item.get("offer_id") is None:
                    continue
                if int(item["offer_id"]) == offer_id:
                    seen_campaigns.add(cid)
                    usages.append(
                        OfferUsageStreamItem(
                            campaign_id=cid,
                            campaign_name=cname,
                            campaign_state=cstate,
                            stream_id=int(stream["id"]),
                            stream_name=str(stream.get("name") or f"Stream #{stream['id']}"),
                            stream_state=stream.get("state"),
                            share=int(item.get("share") or 0),
                            offer_state=str(item.get("state") or "active"),
                        )
                    )

    return OfferUsageResponse(
        offer=offer_item,
        total_campaigns=len(seen_campaigns),
        total_streams=len(usages),
        usages=usages,
    )

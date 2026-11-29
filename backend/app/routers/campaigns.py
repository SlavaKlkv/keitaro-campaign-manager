"""Роутер операций с кампаниями и потоками Keitaro."""

import asyncio
from datetime import UTC, datetime
import secrets
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db, log_operation
from app.deps import get_keitaro_client
from app.health_audit import audit_campaign_streams
from app.keitaro import KeitaroClient, KeitaroError
from app.keitaro_helpers import build_keitaro_campaign_url, build_tracking_url, extract_rows
from app.models import StreamOfferSnapshot
from app.schemas import (
    CampaignCreateRequest,
    CampaignCreateResponse,
    CampaignHealthSummary,
    CampaignStateUpdateResponse,
    CampaignStreamsResponse,
    CampaignSummary,
    CampaignUpdateRequest,
    StreamCreateRequest,
    StreamFilterItem,
    StreamInfo,
    StreamOfferItem,
    StreamStateUpdateResponse,
    StreamUpdateRequest,
    UpdateStreamOffersRequest,
    UpdateStreamOffersResponse,
)

router = APIRouter(prefix="/api/campaigns", tags=["campaigns"])


def apply_campaign_name_prefix(name: str, prefix: str) -> str:
    """Добавляет префикс к имени кампании из CAMPAIGN_NAME_PREFIX, если его ещё нет."""
    clean_name = name.strip()
    if not prefix or not prefix.strip():
        return clean_name
    if clean_name.startswith(prefix):
        return clean_name
    return f"{prefix}{clean_name}"


def compute_offer_diff(
    before: list[dict[str, Any]],
    after: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Вычисляет структурированный diff «было → стало» по офферам и их долям."""
    before_map = {int(item["offer_id"]): item for item in before}
    after_map = {int(item["offer_id"]): item for item in after}
    ordered_ids: list[int] = [int(item["offer_id"]) for item in before]
    for item in after:
        oid = int(item["offer_id"])
        if oid not in before_map:
            ordered_ids.append(oid)

    diff: list[dict[str, Any]] = []
    for oid in ordered_ids:
        b = before_map.get(oid)
        a = after_map.get(oid)
        name = str((a or b or {}).get("name") or f"Offer #{oid}")
        if b is None and a is not None:
            change = "added"
        elif a is None and b is not None:
            change = "removed"
        elif b is not None and a is not None:
            if int(b.get("share", 0)) != int(a.get("share", 0)) or b.get("state") != a.get("state"):
                change = "changed"
            else:
                change = "unchanged"
        else:
            continue
        diff.append(
            {
                "offer_id": oid,
                "name": name,
                "change": change,
                "before_share": int(b["share"]) if b is not None else None,
                "after_share": int(a["share"]) if a is not None else None,
                "before_state": b.get("state") if b is not None else None,
                "after_state": a.get("state") if a is not None else None,
            }
        )
    return diff


def upsert_stream_snapshots(
    db: Session,
    *,
    campaign_id: int,
    stream_id: int,
    offers: list[dict[str, Any]],
) -> None:
    """Обновляет локальный снимок известных офферов потока в PostgreSQL."""
    now = datetime.now(UTC)
    existing = {
        row.offer_id: row
        for row in db.scalars(select(StreamOfferSnapshot).where(StreamOfferSnapshot.stream_id == stream_id)).all()
    }
    for item in offers:
        oid = int(item["offer_id"])
        name = str(item.get("name") or f"Offer #{oid}")[:255]
        share = int(item.get("share") or 0)
        if oid in existing:
            snap = existing[oid]
            snap.campaign_id = campaign_id
            snap.offer_name = name
            snap.last_share = share
            snap.last_seen_at = now
        else:
            db.add(
                StreamOfferSnapshot(
                    campaign_id=campaign_id,
                    stream_id=stream_id,
                    offer_id=oid,
                    offer_name=name,
                    last_share=share,
                    last_seen_at=now,
                )
            )
    try:
        db.commit()
    except Exception:
        db.rollback()


def _build_stream_info(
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
        if not isinstance(item, dict) or item.get("offer_id") is None:
            continue
        oid = int(item["offer_id"])
        catalog_entry = offer_catalog.get(oid, {})
        offer_name = str(catalog_entry.get("name") or item.get("name") or f"Offer #{oid}")
        raw_country = catalog_entry.get("country")
        offers.append(
            StreamOfferItem(
                offer_id=oid,
                name=offer_name,
                share=int(item.get("share") or 0),
                state=str(item.get("state") or "active"),
                country=[str(c) for c in raw_country] if isinstance(raw_country, list) else [],
                removed_externally=False,
            )
        )

    return StreamInfo(
        id=stream_id,
        campaign_id=int(row.get("campaign_id") or campaign_id),
        name=str(row.get("name") or f"Stream #{stream_id}"),
        type=row.get("type"),
        position=int(row["position"]) if row.get("position") is not None else None,
        weight=int(row["weight"]) if row.get("weight") is not None else None,
        schema=row.get("schema"),
        action_type=row.get("action_type"),
        action_payload=row.get("action_payload"),
        state=row.get("state"),
        filters=filters,
        offers=offers,
    )


def _to_campaign_summary(row: dict[str, Any], base_url: str | None) -> CampaignSummary:
    cid = int(row["id"])
    return CampaignSummary(
        id=cid,
        name=str(row.get("name", f"Campaign #{cid}")),
        alias=row.get("alias"),
        state=row.get("state"),
        domain_id=int(row["domain_id"]) if row.get("domain_id") is not None else None,
        domain=row.get("domain"),
        group_id=int(row["group_id"]) if row.get("group_id") is not None else None,
        group=row.get("group"),
        traffic_source_id=(int(row["traffic_source_id"]) if row.get("traffic_source_id") is not None else None),
        type=row.get("type"),
        cost_type=row.get("cost_type"),
        keitaro_url=build_keitaro_campaign_url(base_url, cid),
    )


@router.get("", response_model=list[CampaignSummary])
async def list_campaigns(
    limit: int = Query(default=200, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    client: KeitaroClient = Depends(get_keitaro_client),
) -> list[CampaignSummary]:
    """Возвращает список активных/архивных кампаний из Keitaro."""
    try:
        payload = await client.list_campaigns(limit=limit, offset=offset)
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    base_url = getattr(client, "base_url", None) or get_settings().keitaro_base_url
    return [
        _to_campaign_summary(row, base_url)
        for row in extract_rows(payload)
        if row.get("id") is not None and row.get("state") != "deleted"
    ]


@router.post("", response_model=CampaignCreateResponse, status_code=status.HTTP_201_CREATED)
async def create_campaign(
    payload: CampaignCreateRequest,
    db: Session = Depends(get_db),
    client: KeitaroClient = Depends(get_keitaro_client),
) -> CampaignCreateResponse:
    """Создаёт кампанию (ротация по позиции, CPC) и 2 потока: Geo→SafeURL и Offer 100%."""
    settings = get_settings()
    try:
        domains_raw, groups_raw, sources_raw, offers_raw = await asyncio.gather(
            client.list_domains(),
            client.list_groups("campaigns"),
            client.list_traffic_sources(),
            client.list_offers(),
        )
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    domain_rows = extract_rows(domains_raw)
    group_rows = extract_rows(groups_raw)
    source_rows = extract_rows(sources_raw)
    offer_rows = extract_rows(offers_raw)

    domain_row = next((r for r in domain_rows if str(r.get("id")) == str(payload.domain_id)), None)
    if domain_row is None:
        raise HTTPException(status_code=422, detail="Выбранный домен не найден в Keitaro")
    if not any(str(r.get("id")) == str(payload.group_id) for r in group_rows):
        raise HTTPException(status_code=422, detail="Выбранная группа кампаний не найдена в Keitaro")
    if not any(str(r.get("id")) == str(payload.traffic_source_id) for r in source_rows):
        raise HTTPException(status_code=422, detail="Выбранный источник трафика не найден в Keitaro")
    if not any(str(r.get("id")) == str(payload.offer_id) for r in offer_rows):
        raise HTTPException(status_code=422, detail="Выбранный оффер не найден в Keitaro")

    effective_name = apply_campaign_name_prefix(payload.name, settings.campaign_name_prefix)
    alias = payload.alias or f"cmp-{secrets.token_hex(4)}"
    campaign_id: int | None = None
    try:
        created: dict[str, Any] = await client.create_campaign(
            {
                "name": effective_name,
                "alias": alias,
                "type": "position",
                "cost_type": "CPC",
                "domain_id": payload.domain_id,
                "group_id": payload.group_id,
                "traffic_source_id": payload.traffic_source_id,
                "state": "active",
            }
        )
        campaign_id = int(created["id"])

        # Flow 1: перехват указанного гео и редирект на SAFE_REDIRECT_URL
        await client.create_stream(
            {
                "campaign_id": campaign_id,
                "name": f"Geo {payload.country_code}",
                "type": "regular",
                "position": 1,
                "schema": "redirect",
                "action_type": "http",
                "action_payload": settings.safe_redirect_url,
                "state": "active",
                "filters": [
                    {
                        "name": "country",
                        "mode": "accept",
                        "payload": [payload.country_code],
                    }
                ],
            }
        )

        # Flow 2: выбранный оффер со 100% веса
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
                        "offer_id": payload.offer_id,
                        "share": 100,
                        "state": "active",
                    }
                ],
            }
        )
    except HTTPException:
        raise
    except (KeitaroError, KeyError, TypeError, ValueError) as exc:
        if campaign_id is not None:
            try:
                await client.disable_campaign(campaign_id)
            except KeitaroError:
                pass
        detail = (
            exc.message if isinstance(exc, KeitaroError) else "Неожиданный формат ответа Keitaro при создании кампании"
        )
        log_operation(
            db,
            operation="campaign.create",
            resource_type="campaign",
            resource_id=campaign_id,
            summary=f"Ошибка создания кампании '{effective_name}': {detail}",
            status="error",
            details={"country_code": payload.country_code, "offer_id": payload.offer_id},
        )
        status_code = exc.status_code if isinstance(exc, KeitaroError) else 502
        raise HTTPException(status_code=status_code, detail=detail) from exc

    resolved_alias = str(created.get("alias") or alias)
    resolved_name = str(created.get("name") or effective_name)
    log_operation(
        db,
        operation="campaign.create",
        resource_type="campaign",
        resource_id=campaign_id,
        summary=f"Создана кампания '{resolved_name}' (Geo {payload.country_code}, оффер #{payload.offer_id})",
        status="success",
        details={
            "alias": resolved_alias,
            "country_code": payload.country_code,
            "offer_id": payload.offer_id,
            "domain_id": payload.domain_id,
            "group_id": payload.group_id,
            "traffic_source_id": payload.traffic_source_id,
        },
    )

    base_url = getattr(client, "base_url", None) or settings.keitaro_base_url
    return CampaignCreateResponse(
        id=campaign_id,
        name=resolved_name,
        alias=resolved_alias,
        country_code=payload.country_code,
        offer_id=payload.offer_id,
        domain_id=payload.domain_id,
        group_id=payload.group_id,
        traffic_source_id=payload.traffic_source_id,
        streams_created=2,
        tracking_url=build_tracking_url(domain_row.get("name"), resolved_alias),
        keitaro_url=build_keitaro_campaign_url(base_url, campaign_id),
    )


@router.get("/health", response_model=dict[int, CampaignHealthSummary])
async def get_campaigns_health(
    limit: int = Query(default=40, ge=1, le=100),
    client: KeitaroClient = Depends(get_keitaro_client),
) -> dict[int, CampaignHealthSummary]:
    """Проводит аудит здоровья потоков по списку активных кампаний."""
    try:
        campaigns_raw, offers_raw = await asyncio.gather(
            client.list_campaigns(limit=limit, offset=0),
            client.list_offers(),
        )
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    offer_catalog: dict[int, dict[str, Any]] = {
        int(row["id"]): row for row in extract_rows(offers_raw) if row.get("id") is not None
    }
    campaigns = [
        row for row in extract_rows(campaigns_raw) if row.get("id") is not None and row.get("state") != "deleted"
    ]

    semaphore = asyncio.Semaphore(8)

    async def _audit_one(cid: int) -> tuple[int, CampaignHealthSummary]:
        async with semaphore:
            try:
                streams_raw = await client.list_campaign_streams(cid)
                return cid, audit_campaign_streams(extract_rows(streams_raw), offer_catalog)
            except KeitaroError:
                return cid, CampaignHealthSummary(status="ok", issues=[])

    results = await asyncio.gather(*(_audit_one(int(c["id"])) for c in campaigns))
    return dict(results)


@router.get("/streams/{stream_id}", response_model=StreamInfo)
async def get_stream_detail(
    stream_id: int,
    client: KeitaroClient = Depends(get_keitaro_client),
) -> StreamInfo:
    """Возвращает один поток по ID вместе с фильтрами и офферами."""
    try:
        stream_raw, offers_raw = await asyncio.gather(
            client.get_stream(stream_id),
            client.list_offers(),
        )
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    if not isinstance(stream_raw, dict) or stream_raw.get("id") is None:
        raise HTTPException(status_code=404, detail=f"Поток #{stream_id} не найден")

    offer_catalog: dict[int, dict[str, Any]] = {
        int(row["id"]): row for row in extract_rows(offers_raw) if row.get("id") is not None
    }
    campaign_id = int(stream_raw.get("campaign_id") or 0)
    return _build_stream_info(stream_raw, campaign_id, offer_catalog)


@router.get("/{campaign_id}", response_model=CampaignSummary)
async def get_campaign_detail(
    campaign_id: int,
    client: KeitaroClient = Depends(get_keitaro_client),
) -> CampaignSummary:
    """Возвращает карточку одной кампании по ID."""
    try:
        campaign_raw = await client.get_campaign(campaign_id)
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    if not isinstance(campaign_raw, dict) or campaign_raw.get("id") is None:
        raise HTTPException(status_code=404, detail=f"Кампания #{campaign_id} не найдена")

    base_url = getattr(client, "base_url", None) or get_settings().keitaro_base_url
    return _to_campaign_summary(campaign_raw, base_url)


@router.get("/{campaign_id}/streams", response_model=CampaignStreamsResponse)
async def get_campaign_streams(
    campaign_id: int,
    db: Session = Depends(get_db),
    client: KeitaroClient = Depends(get_keitaro_client),
) -> CampaignStreamsResponse:
    """Загружает карточку кампании и её потоки из Keitaro (FETCH STREAMS FROM KT), отслеживая внешние удаления."""
    try:
        campaign_raw, streams_raw, offers_raw = await asyncio.gather(
            client.get_campaign(campaign_id),
            client.list_campaign_streams(campaign_id),
            client.list_offers(),
        )
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    if not isinstance(campaign_raw, dict) or campaign_raw.get("id") is None:
        raise HTTPException(status_code=404, detail="Кампания не найдена в Keitaro")

    offer_catalog: dict[int, dict[str, Any]] = {
        int(row["id"]): row for row in extract_rows(offers_raw) if row.get("id") is not None
    }

    raw_stream_rows = extract_rows(streams_raw)
    health = audit_campaign_streams(raw_stream_rows, offer_catalog)

    streams: list[StreamInfo] = []
    for row in raw_stream_rows:
        if row.get("id") is None:
            continue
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
        current_offer_dicts: list[dict[str, Any]] = []
        current_offer_ids: set[int] = set()
        for item in raw_offers:
            if not isinstance(item, dict) or item.get("offer_id") is None:
                continue
            oid = int(item["offer_id"])
            current_offer_ids.add(oid)
            catalog_entry = offer_catalog.get(oid, {})
            offer_name = str(catalog_entry.get("name") or item.get("name") or f"Offer #{oid}")
            share = int(item.get("share") or 0)
            current_offer_dicts.append({"offer_id": oid, "name": offer_name, "share": share})
            raw_country = catalog_entry.get("country")
            offers.append(
                StreamOfferItem(
                    offer_id=oid,
                    name=offer_name,
                    share=share,
                    state=str(item.get("state") or "active"),
                    country=[str(c) for c in raw_country] if isinstance(raw_country, list) else [],
                    removed_externally=False,
                )
            )

        # Отслеживаем офферы, пропавшие из потока на стороне Keitaro
        if row.get("schema") == "landings":
            known_snapshots = db.scalars(
                select(StreamOfferSnapshot)
                .where(StreamOfferSnapshot.stream_id == stream_id)
                .order_by(StreamOfferSnapshot.id)
            ).all()
            for snap in known_snapshots:
                if snap.offer_id not in current_offer_ids:
                    catalog_entry = offer_catalog.get(snap.offer_id, {})
                    raw_country = catalog_entry.get("country")
                    offers.append(
                        StreamOfferItem(
                            offer_id=snap.offer_id,
                            name=str(catalog_entry.get("name") or snap.offer_name or f"Offer #{snap.offer_id}"),
                            share=0,
                            state="removed",
                            country=([str(c) for c in raw_country] if isinstance(raw_country, list) else []),
                            removed_externally=True,
                        )
                    )
            if current_offer_dicts:
                upsert_stream_snapshots(
                    db,
                    campaign_id=campaign_id,
                    stream_id=stream_id,
                    offers=current_offer_dicts,
                )

        streams.append(
            StreamInfo(
                id=stream_id,
                campaign_id=int(row.get("campaign_id") or campaign_id),
                name=str(row.get("name") or f"Stream #{stream_id}"),
                type=row.get("type"),
                position=int(row["position"]) if row.get("position") is not None else None,
                weight=int(row["weight"]) if row.get("weight") is not None else None,
                schema=row.get("schema"),
                action_type=row.get("action_type"),
                action_payload=row.get("action_payload"),
                state=row.get("state"),
                filters=filters,
                offers=offers,
            )
        )

    streams.sort(key=lambda s: (s.position if s.position is not None else 9999, s.id))
    base_url = getattr(client, "base_url", None) or get_settings().keitaro_base_url
    return CampaignStreamsResponse(
        campaign=_to_campaign_summary(campaign_raw, base_url),
        streams=streams,
        health=health,
    )


@router.put(
    "/{campaign_id}/streams/{stream_id}/offers",
    response_model=UpdateStreamOffersResponse,
)
async def update_stream_offers(
    campaign_id: int,
    stream_id: int,
    payload: UpdateStreamOffersRequest,
    db: Session = Depends(get_db),
    client: KeitaroClient = Depends(get_keitaro_client),
) -> UpdateStreamOffersResponse:
    """Обновляет список офферов и долей потока в Keitaro (PUSH TO KT) и фиксирует diff в журнале."""
    try:
        streams_raw, offers_raw = await asyncio.gather(
            client.list_campaign_streams(campaign_id),
            client.list_offers(),
        )
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    stream = next(
        (row for row in extract_rows(streams_raw) if int(row.get("id", -1)) == stream_id),
        None,
    )
    if stream is None:
        raise HTTPException(status_code=404, detail="Поток не найден в указанной кампании")
    if stream.get("schema") != "landings":
        raise HTTPException(
            status_code=409,
            detail="Редактирование офферов поддерживается только для потоков со схемой landings",
        )

    offer_catalog: dict[int, dict[str, Any]] = {
        int(row["id"]): row for row in extract_rows(offers_raw) if row.get("id") is not None
    }
    unknown_ids = [item.offer_id for item in payload.offers if item.offer_id not in offer_catalog]
    if unknown_ids:
        raise HTTPException(
            status_code=422,
            detail=f"Неизвестные offer_id: {unknown_ids}",
        )

    raw_stream_offers = stream.get("offers")
    stream_offers: list[Any] = raw_stream_offers if isinstance(raw_stream_offers, list) else []
    before_offers: list[dict[str, Any]] = [
        {
            "offer_id": int(item["offer_id"]),
            "name": str(
                offer_catalog.get(int(item["offer_id"]), {}).get("name")
                or item.get("name")
                or f"Offer #{item['offer_id']}"
            ),
            "share": int(item.get("share") or 0),
            "state": str(item.get("state") or "active"),
        }
        for item in stream_offers
        if isinstance(item, dict) and item.get("offer_id") is not None
    ]

    after_offers: list[dict[str, Any]] = [
        {
            "offer_id": item.offer_id,
            "name": str(offer_catalog.get(item.offer_id, {}).get("name") or f"Offer #{item.offer_id}"),
            "share": item.share,
            "state": item.state,
        }
        for item in payload.offers
    ]
    diff = compute_offer_diff(before_offers, after_offers)

    keitaro_offers = [{"offer_id": item.offer_id, "share": item.share, "state": item.state} for item in payload.offers]
    try:
        updated = await client.update_stream(stream_id, {"offers": keitaro_offers})
    except KeitaroError as exc:
        log_operation(
            db,
            operation="stream.offers.update",
            resource_type="stream",
            resource_id=stream_id,
            summary=f"Ошибка обновления офферов потока #{stream_id} (кампания #{campaign_id}): {exc.message}",
            status="error",
            details={
                "campaign_id": campaign_id,
                "stream_id": stream_id,
                "offers": keitaro_offers,
                "before": before_offers,
                "after": after_offers,
                "diff": diff,
            },
        )
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    upsert_stream_snapshots(
        db,
        campaign_id=campaign_id,
        stream_id=stream_id,
        offers=before_offers + after_offers,
    )

    log_operation(
        db,
        operation="stream.offers.update",
        resource_type="stream",
        resource_id=stream_id,
        summary=f"Обновлены офферы потока #{stream_id} кампании #{campaign_id} ({len(keitaro_offers)} шт.)",
        status="success",
        details={
            "campaign_id": campaign_id,
            "stream_id": stream_id,
            "offers": keitaro_offers,
            "before": before_offers,
            "after": after_offers,
            "diff": diff,
        },
    )
    return UpdateStreamOffersResponse(
        campaign_id=campaign_id,
        stream_id=stream_id,
        offers=payload.offers,
        updated=isinstance(updated, dict) or updated is None,
    )


@router.delete("/{campaign_id}", status_code=status.HTTP_200_OK)
async def delete_campaign(
    campaign_id: int,
    db: Session = Depends(get_db),
    client: KeitaroClient = Depends(get_keitaro_client),
) -> dict[str, Any]:
    """Удаляет кампанию в Keitaro и фиксирует событие в журнале."""
    try:
        await client.delete_campaign(campaign_id)
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    log_operation(
        db,
        operation="campaign.delete",
        resource_type="campaign",
        resource_id=campaign_id,
        summary=f"Удалена кампания #{campaign_id}",
        status="success",
    )
    return {"deleted": True, "campaign_id": campaign_id}


async def _set_campaign_state(
    campaign_id: int,
    action: str,
    db: Session,
    client: KeitaroClient,
) -> CampaignStateUpdateResponse:
    target_state = "active" if action == "enable" else "disabled"
    try:
        if action == "enable":
            updated = await client.enable_campaign(campaign_id)
        else:
            updated = await client.disable_campaign(campaign_id)
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    resolved_state = str(updated.get("state") or target_state) if isinstance(updated, dict) else target_state
    log_operation(
        db,
        operation=f"campaign.{action}",
        resource_type="campaign",
        resource_id=campaign_id,
        summary=f"Кампания #{campaign_id} переведена в статус '{resolved_state}'",
        status="success",
        details={"campaign_id": campaign_id, "state": resolved_state},
    )
    return CampaignStateUpdateResponse(campaign_id=campaign_id, state=resolved_state, updated=True)


@router.post("/{campaign_id}/enable", response_model=CampaignStateUpdateResponse)
async def enable_campaign(
    campaign_id: int,
    db: Session = Depends(get_db),
    client: KeitaroClient = Depends(get_keitaro_client),
) -> CampaignStateUpdateResponse:
    """Включает кампанию в Keitaro."""
    return await _set_campaign_state(campaign_id, "enable", db, client)


@router.post("/{campaign_id}/disable", response_model=CampaignStateUpdateResponse)
async def disable_campaign(
    campaign_id: int,
    db: Session = Depends(get_db),
    client: KeitaroClient = Depends(get_keitaro_client),
) -> CampaignStateUpdateResponse:
    """Ставит кампанию на паузу в Keitaro."""
    return await _set_campaign_state(campaign_id, "disable", db, client)


@router.put("/{campaign_id}", response_model=CampaignSummary)
async def update_campaign(
    campaign_id: int,
    payload: CampaignUpdateRequest,
    db: Session = Depends(get_db),
    client: KeitaroClient = Depends(get_keitaro_client),
) -> CampaignSummary:
    """Обновляет параметры кампании (имя, домен, группу, источник трафика)."""
    update_data = payload.model_dump(exclude_none=True)
    try:
        updated = await client.update_campaign(campaign_id, update_data)
        if not isinstance(updated, dict) or updated.get("id") is None:
            updated = await client.get_campaign(campaign_id)
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    if not isinstance(updated, dict) or updated.get("id") is None:
        raise HTTPException(status_code=404, detail="Кампания не найдена в Keitaro")

    log_operation(
        db,
        operation="campaign.update",
        resource_type="campaign",
        resource_id=campaign_id,
        summary=f"Обновлены параметры кампании #{campaign_id}",
        status="success",
        details=update_data,
    )
    base_url = getattr(client, "base_url", None) or get_settings().keitaro_base_url
    return _to_campaign_summary(updated, base_url)


@router.post(
    "/{campaign_id}/streams",
    response_model=StreamInfo,
    status_code=status.HTTP_201_CREATED,
)
async def create_campaign_stream(
    campaign_id: int,
    payload: StreamCreateRequest,
    db: Session = Depends(get_db),
    client: KeitaroClient = Depends(get_keitaro_client),
) -> StreamInfo:
    """Создаёт новый поток (Geo-редирект или поток с оффером) в существующей кампании."""
    settings = get_settings()
    try:
        streams_raw, offers_raw = await asyncio.gather(
            client.list_campaign_streams(campaign_id),
            client.list_offers(),
        )
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    existing_streams = extract_rows(streams_raw)
    max_pos = max((int(s["position"]) for s in existing_streams if s.get("position") is not None), default=0)
    position = payload.position if payload.position is not None else max_pos + 1

    offer_catalog: dict[int, dict[str, Any]] = {
        int(row["id"]): row for row in extract_rows(offers_raw) if row.get("id") is not None
    }

    stream_payload: dict[str, Any] = {
        "campaign_id": campaign_id,
        "name": payload.name,
        "type": "regular",
        "position": position,
        "state": "active",
    }

    if payload.stream_type == "geo_redirect":
        stream_payload["schema"] = "redirect"
        stream_payload["action_type"] = "http"
        stream_payload["action_payload"] = payload.redirect_url or settings.safe_redirect_url
        stream_payload["filters"] = [{"name": "country", "mode": "accept", "payload": payload.country_codes}]
    else:
        assert payload.offer_id is not None
        if payload.offer_id not in offer_catalog:
            raise HTTPException(status_code=422, detail=f"Оффер #{payload.offer_id} не найден в Keitaro")
        stream_payload["schema"] = "landings"
        stream_payload["action_type"] = "do_nothing"
        stream_payload["offers"] = [{"offer_id": payload.offer_id, "share": 100, "state": "active"}]
        if payload.country_codes:
            stream_payload["filters"] = [{"name": "country", "mode": "accept", "payload": payload.country_codes}]

    try:
        created = await client.create_stream(stream_payload)
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    if not isinstance(created, dict) or created.get("id") is None:
        raise HTTPException(status_code=502, detail="Keitaro не вернул созданный поток")

    stream_id = int(created["id"])
    log_operation(
        db,
        operation="stream.create",
        resource_type="stream",
        resource_id=stream_id,
        summary=f"Создан поток #{stream_id} '{payload.name}' в кампании #{campaign_id}",
        status="success",
        details={"campaign_id": campaign_id, "stream_type": payload.stream_type},
    )
    return _build_stream_info(created, campaign_id, offer_catalog)


@router.put("/{campaign_id}/streams/{stream_id}", response_model=StreamInfo)
async def update_campaign_stream(
    campaign_id: int,
    stream_id: int,
    payload: StreamUpdateRequest,
    db: Session = Depends(get_db),
    client: KeitaroClient = Depends(get_keitaro_client),
) -> StreamInfo:
    """Обновляет название, GEO-фильтр и URL редиректа потока."""
    try:
        streams_raw, offers_raw = await asyncio.gather(
            client.list_campaign_streams(campaign_id),
            client.list_offers(),
        )
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    stream = next(
        (row for row in extract_rows(streams_raw) if int(row.get("id", -1)) == stream_id),
        None,
    )
    if stream is None:
        raise HTTPException(status_code=404, detail="Поток не найден в указанной кампании")

    update_data: dict[str, Any] = {}
    if payload.name is not None:
        update_data["name"] = payload.name

    if payload.redirect_url is not None:
        if stream.get("schema") == "landings":
            raise HTTPException(
                status_code=409,
                detail="URL редиректа можно менять только у redirect-потока",
            )
        update_data["action_payload"] = payload.redirect_url

    if payload.country_codes is not None:
        raw_filters = stream.get("filters")
        current_filters: list[dict[str, Any]] = [
            dict(f) for f in (raw_filters if isinstance(raw_filters, list) else []) if isinstance(f, dict)
        ]
        other_filters = [f for f in current_filters if f.get("name") != "country"]
        if payload.country_codes:
            existing_country = next((f for f in current_filters if f.get("name") == "country"), None)
            mode = str(existing_country.get("mode") or "accept") if existing_country else "accept"
            other_filters.insert(0, {"name": "country", "mode": mode, "payload": payload.country_codes})
        update_data["filters"] = other_filters

    try:
        updated = await client.update_stream(stream_id, update_data)
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    merged = dict(stream)
    merged.update(update_data)
    if isinstance(updated, dict):
        merged.update(updated)

    offer_catalog: dict[int, dict[str, Any]] = {
        int(row["id"]): row for row in extract_rows(offers_raw) if row.get("id") is not None
    }
    log_operation(
        db,
        operation="stream.update",
        resource_type="stream",
        resource_id=stream_id,
        summary=f"Обновлён поток #{stream_id} в кампании #{campaign_id}",
        status="success",
        details={"campaign_id": campaign_id, **update_data},
    )
    return _build_stream_info(merged, campaign_id, offer_catalog)


@router.delete("/{campaign_id}/streams/{stream_id}", status_code=status.HTTP_200_OK)
async def delete_campaign_stream(
    campaign_id: int,
    stream_id: int,
    db: Session = Depends(get_db),
    client: KeitaroClient = Depends(get_keitaro_client),
) -> dict[str, Any]:
    """Удаляет поток из кампании в Keitaro."""
    try:
        streams_raw = await client.list_campaign_streams(campaign_id)
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    if not any(int(row.get("id", -1)) == stream_id for row in extract_rows(streams_raw)):
        raise HTTPException(status_code=404, detail="Поток не найден в указанной кампании")

    try:
        await client.delete_stream(stream_id)
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    log_operation(
        db,
        operation="stream.delete",
        resource_type="stream",
        resource_id=stream_id,
        summary=f"Удалён поток #{stream_id} из кампании #{campaign_id}",
        status="success",
        details={"campaign_id": campaign_id, "stream_id": stream_id},
    )
    return {"deleted": True, "campaign_id": campaign_id, "stream_id": stream_id}


async def _set_stream_state(
    campaign_id: int,
    stream_id: int,
    action: str,
    db: Session,
    client: KeitaroClient,
) -> StreamStateUpdateResponse:
    try:
        streams_raw = await client.list_campaign_streams(campaign_id)
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    if not any(int(row.get("id", -1)) == stream_id for row in extract_rows(streams_raw)):
        raise HTTPException(status_code=404, detail="Поток не найден в указанной кампании")

    target_state = "active" if action == "enable" else "disabled"
    try:
        if action == "enable":
            updated = await client.enable_stream(stream_id)
        else:
            updated = await client.disable_stream(stream_id)
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    resolved_state = str(updated.get("state") or target_state) if isinstance(updated, dict) else target_state
    log_operation(
        db,
        operation=f"stream.{action}",
        resource_type="stream",
        resource_id=stream_id,
        summary=f"Поток #{stream_id} кампании #{campaign_id} переведён в '{resolved_state}'",
        status="success",
        details={"campaign_id": campaign_id, "stream_id": stream_id, "state": resolved_state},
    )
    return StreamStateUpdateResponse(
        campaign_id=campaign_id,
        stream_id=stream_id,
        state=resolved_state,
        updated=True,
    )


@router.post("/{campaign_id}/streams/{stream_id}/enable", response_model=StreamStateUpdateResponse)
async def enable_campaign_stream(
    campaign_id: int,
    stream_id: int,
    db: Session = Depends(get_db),
    client: KeitaroClient = Depends(get_keitaro_client),
) -> StreamStateUpdateResponse:
    """Включает поток в Keitaro."""
    return await _set_stream_state(campaign_id, stream_id, "enable", db, client)


@router.post("/{campaign_id}/streams/{stream_id}/disable", response_model=StreamStateUpdateResponse)
async def disable_campaign_stream(
    campaign_id: int,
    stream_id: int,
    db: Session = Depends(get_db),
    client: KeitaroClient = Depends(get_keitaro_client),
) -> StreamStateUpdateResponse:
    """Ставит поток на паузу в Keitaro."""
    return await _set_stream_state(campaign_id, stream_id, "disable", db, client)

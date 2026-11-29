"""Роутер операций с кампаниями и потоками Keitaro."""

import asyncio
import logging
import secrets
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db, log_operation
from app.deps import get_keitaro_client
from app.health_audit import audit_campaign_streams
from app.keitaro import KeitaroClientProtocol, KeitaroError
from app.keitaro_helpers import build_keitaro_campaign_url, build_tracking_url, extract_rows
from app.models import StreamOfferSnapshot
from app.monitor import run_health_audit_and_notify
from app.profiles import get_active_profile_id
from app.schemas import (
    CampaignCreateRequest,
    CampaignCreateResponse,
    CampaignHealthSummary,
    CampaignStateUpdateResponse,
    CampaignStreamsResponse,
    CampaignSummary,
    CampaignUpdateRequest,
    HealthIssue,
    HealthNotifyResponse,
    StreamFilterItem,
    StreamInfo,
    StreamOfferItem,
    StreamReorderRequest,
    StreamReorderResponse,
    UpdateStreamOffersRequest,
    UpdateStreamOffersResponse,
)
from app.services.keitaro_ops import (
    apply_campaign_name_prefix,
    gather_bounded,
    rollback_created_campaign,
    safe_int,
    to_campaign_summary,
)
from app.services.offers import (
    compute_offer_diff,
    delete_campaign_snapshots,
    upsert_stream_snapshots,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/campaigns", tags=["campaigns"])


@router.get("", response_model=list[CampaignSummary])
async def list_campaigns(
    limit: int = Query(default=200, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    client: KeitaroClientProtocol = Depends(get_keitaro_client),
) -> list[CampaignSummary]:
    """Возвращает список активных/архивных кампаний из Keitaro."""
    try:
        payload = await client.list_campaigns(limit=limit, offset=offset)
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    base_url = getattr(client, "base_url", None) or get_settings().keitaro_base_url
    return [
        to_campaign_summary(row, base_url)
        for row in extract_rows(payload)
        if row.get("id") is not None and row.get("state") != "deleted"
    ]


@router.post("", response_model=CampaignCreateResponse, status_code=status.HTTP_201_CREATED)
async def create_campaign(
    payload: CampaignCreateRequest,
    db: Session = Depends(get_db),
    client: KeitaroClientProtocol = Depends(get_keitaro_client),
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
            await rollback_created_campaign(client, campaign_id)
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
    client: KeitaroClientProtocol = Depends(get_keitaro_client),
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

    async def _audit_one(cid: int) -> tuple[int, CampaignHealthSummary]:
        try:
            streams_raw = await client.list_campaign_streams(cid)
            return cid, audit_campaign_streams(extract_rows(streams_raw), offer_catalog)
        except KeitaroError as exc:
            return cid, CampaignHealthSummary(
                status="error",
                issues=[
                    HealthIssue(
                        code="streams_fetch_failed",
                        severity="error",
                        stream_id=None,
                        message=f"Не удалось получить потоки кампании #{cid}: {exc.message}",
                    )
                ],
            )

    results = await gather_bounded([_audit_one(int(c["id"])) for c in campaigns], limit=8)
    return dict(results)


@router.post("/health/notify", response_model=HealthNotifyResponse)
async def trigger_health_notify(
    db: Session = Depends(get_db),
    client: KeitaroClientProtocol = Depends(get_keitaro_client),
) -> HealthNotifyResponse:
    """Запускает аудит здоровья всех кампаний и отправляет отчёт в Webhook / Telegram."""
    try:
        return await run_health_audit_and_notify(client, db, get_settings(), manual=True)
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc


@router.get("/{id}", response_model=CampaignSummary)
async def get_campaign_detail(
    id: int,  # noqa: A002
    client: KeitaroClientProtocol = Depends(get_keitaro_client),
) -> CampaignSummary:
    """Возвращает карточку одной кампании по ID."""
    campaign_id = id
    try:
        campaign_raw = await client.get_campaign(campaign_id)
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    if not isinstance(campaign_raw, dict) or campaign_raw.get("id") is None:
        raise HTTPException(status_code=404, detail=f"Кампания #{campaign_id} не найдена")

    base_url = getattr(client, "base_url", None) or get_settings().keitaro_base_url
    return to_campaign_summary(campaign_raw, base_url)


@router.get("/{id}/streams", response_model=CampaignStreamsResponse)
async def get_campaign_streams(
    id: int,  # noqa: A002
    db: Session = Depends(get_db),
    client: KeitaroClientProtocol = Depends(get_keitaro_client),
) -> CampaignStreamsResponse:
    """Загружает карточку кампании и её потоки из Keitaro (FETCH STREAMS FROM KT), отслеживая внешние удаления."""
    campaign_id = id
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

    # Предзагружаем все снимки потоков кампании одним запросом к БД (исключая N+1)
    active_profile = get_active_profile_id()
    all_snapshots = db.scalars(
        select(StreamOfferSnapshot)
        .where(
            StreamOfferSnapshot.profile_id == active_profile,
            StreamOfferSnapshot.campaign_id == campaign_id,
        )
        .order_by(StreamOfferSnapshot.id)
    ).all()
    snapshots_by_stream: dict[int, list[StreamOfferSnapshot]] = {}
    existing_by_stream: dict[int, dict[int, StreamOfferSnapshot]] = {}
    for snap in all_snapshots:
        snapshots_by_stream.setdefault(snap.stream_id, []).append(snap)
        existing_by_stream.setdefault(snap.stream_id, {})[snap.offer_id] = snap

    has_pending_snapshot_writes = False
    streams: list[StreamInfo] = []
    for row in raw_stream_rows:
        stream_id = safe_int(row.get("id"))
        if stream_id is None:
            continue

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
            if not isinstance(item, dict):
                continue
            oid = safe_int(item.get("offer_id"))
            if oid is None:
                continue
            current_offer_ids.add(oid)
            catalog_entry = offer_catalog.get(oid, {})
            offer_name = str(catalog_entry.get("name") or item.get("name") or f"Offer #{oid}")
            share = safe_int(item.get("share"), 0) or 0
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
            known_snapshots = snapshots_by_stream.get(stream_id, [])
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
                    profile_id=active_profile,
                    commit=False,
                    preloaded_existing=existing_by_stream.setdefault(stream_id, {}),
                )
                has_pending_snapshot_writes = True

        streams.append(
            StreamInfo(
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
        )

    if has_pending_snapshot_writes:
        try:
            db.commit()
        except Exception as exc:
            logger.warning("Не удалось зафиксировать снимки кампании #%d: %s", campaign_id, exc)
            db.rollback()

    streams.sort(key=lambda s: (s.position if s.position is not None else 9999, s.id))
    base_url = getattr(client, "base_url", None) or get_settings().keitaro_base_url
    return CampaignStreamsResponse(
        campaign=to_campaign_summary(campaign_raw, base_url),
        streams=streams,
        health=health,
    )


@router.put("/{campaign_id}/streams/reorder", response_model=StreamReorderResponse)
async def reorder_campaign_streams(
    campaign_id: int,
    payload: StreamReorderRequest,
    db: Session = Depends(get_db),
    client: KeitaroClientProtocol = Depends(get_keitaro_client),
) -> StreamReorderResponse:
    """Обновляет позиции (position = 1..N) потоков кампании в Keitaro."""
    try:
        streams_raw = await client.list_campaign_streams(campaign_id)
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    existing_ids = {sid for row in extract_rows(streams_raw) if (sid := safe_int(row.get("id"))) is not None}
    missing = [sid for sid in payload.stream_ids if sid not in existing_ids]
    if missing:
        raise HTTPException(
            status_code=404,
            detail=f"Потоки {missing} не найдены в кампании #{campaign_id}",
        )

    try:
        await gather_bounded(
            [
                client.update_stream(stream_id, {"position": index})
                for index, stream_id in enumerate(payload.stream_ids, start=1)
            ],
            limit=8,
        )
    except KeitaroError as exc:
        log_operation(
            db,
            operation="stream.reorder",
            resource_type="campaign",
            resource_id=campaign_id,
            summary=f"Ошибка изменения порядка потоков кампании #{campaign_id}",
            status="error",
            details={"campaign_id": campaign_id, "stream_ids": payload.stream_ids, "error": exc.message},
        )
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    log_operation(
        db,
        operation="stream.reorder",
        resource_type="campaign",
        resource_id=campaign_id,
        summary=f"Обновлён порядок потоков кампании #{campaign_id}: {payload.stream_ids}",
        status="success",
        details={"campaign_id": campaign_id, "stream_ids": payload.stream_ids},
    )
    return StreamReorderResponse(
        campaign_id=campaign_id,
        stream_ids=payload.stream_ids,
        updated=True,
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
    client: KeitaroClientProtocol = Depends(get_keitaro_client),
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
        (row for row in extract_rows(streams_raw) if safe_int(row.get("id")) == stream_id),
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
    before_offers: list[dict[str, Any]] = []
    for item in stream_offers:
        if not isinstance(item, dict):
            continue
        oid = safe_int(item.get("offer_id"))
        if oid is None:
            continue
        before_offers.append(
            {
                "offer_id": oid,
                "name": str(offer_catalog.get(oid, {}).get("name") or item.get("name") or f"Offer #{oid}"),
                "share": safe_int(item.get("share"), 0) or 0,
                "state": str(item.get("state") or "active"),
            }
        )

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


@router.delete("/{id}", status_code=status.HTTP_200_OK)
async def delete_campaign(
    id: int,  # noqa: A002
    db: Session = Depends(get_db),
    client: KeitaroClientProtocol = Depends(get_keitaro_client),
) -> dict[str, Any]:
    """Удаляет кампанию в Keitaro, очищает её снимки и фиксирует событие в журнале."""
    campaign_id = id
    try:
        await client.delete_campaign(campaign_id)
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    delete_campaign_snapshots(db, campaign_id)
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
    client: KeitaroClientProtocol,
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


@router.post("/{id}/enable", response_model=CampaignStateUpdateResponse)
async def enable_campaign(
    id: int,  # noqa: A002
    db: Session = Depends(get_db),
    client: KeitaroClientProtocol = Depends(get_keitaro_client),
) -> CampaignStateUpdateResponse:
    """Включает кампанию в Keitaro."""
    return await _set_campaign_state(id, "enable", db, client)


@router.post("/{id}/disable", response_model=CampaignStateUpdateResponse)
async def disable_campaign(
    id: int,  # noqa: A002
    db: Session = Depends(get_db),
    client: KeitaroClientProtocol = Depends(get_keitaro_client),
) -> CampaignStateUpdateResponse:
    """Ставит кампанию на паузу в Keitaro."""
    return await _set_campaign_state(id, "disable", db, client)


@router.put("/{id}", response_model=CampaignSummary)
async def update_campaign(
    id: int,  # noqa: A002
    payload: CampaignUpdateRequest,
    db: Session = Depends(get_db),
    client: KeitaroClientProtocol = Depends(get_keitaro_client),
) -> CampaignSummary:
    """Обновляет параметры кампании (имя, домен, группу, источник трафика)."""
    campaign_id = id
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
    return to_campaign_summary(updated, base_url)

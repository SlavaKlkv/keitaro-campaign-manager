"""Роутер операций с потоками Keitaro (/api/v1/streams)."""

import asyncio
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.v1.campaigns import _build_stream_info
from app.config import get_settings
from app.database import get_db, log_operation
from app.deps import get_keitaro_client
from app.keitaro import KeitaroClient, KeitaroError
from app.keitaro_helpers import extract_rows
from app.schemas import (
    StreamCreateRequest,
    StreamInfo,
    StreamStateUpdateResponse,
    StreamUpdateRequest,
)

router = APIRouter(prefix="/streams", tags=["streams"])


@router.get("/{id}", response_model=StreamInfo)
async def get_stream_detail(
    id: int,  # noqa: A002
    client: KeitaroClient = Depends(get_keitaro_client),
) -> StreamInfo:
    """Возвращает один поток по ID вместе с фильтрами и офферами."""
    stream_id = id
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


@router.post("", response_model=StreamInfo, status_code=status.HTTP_201_CREATED)
async def create_stream(
    payload: StreamCreateRequest,
    db: Session = Depends(get_db),
    client: KeitaroClient = Depends(get_keitaro_client),
) -> StreamInfo:
    """Создаёт новый поток (Geo-редирект или поток с оффером) в существующей кампании."""
    settings = get_settings()
    campaign_id = payload.campaign_id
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


@router.put("/{id}", response_model=StreamInfo)
async def update_stream(
    id: int,  # noqa: A002
    payload: StreamUpdateRequest,
    db: Session = Depends(get_db),
    client: KeitaroClient = Depends(get_keitaro_client),
) -> StreamInfo:
    """Обновляет название, GEO-фильтр и URL редиректа потока."""
    stream_id = id
    try:
        stream_raw, offers_raw = await asyncio.gather(
            client.get_stream(stream_id),
            client.list_offers(),
        )
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    if not isinstance(stream_raw, dict) or stream_raw.get("id") is None:
        raise HTTPException(status_code=404, detail=f"Поток #{stream_id} не найден")

    campaign_id = int(stream_raw.get("campaign_id") or 0)
    update_data: dict[str, Any] = {}
    if payload.name is not None:
        update_data["name"] = payload.name

    if payload.redirect_url is not None:
        if stream_raw.get("schema") == "landings":
            raise HTTPException(
                status_code=409,
                detail="URL редиректа можно менять только у redirect-потока",
            )
        update_data["action_payload"] = payload.redirect_url

    if payload.country_codes is not None:
        raw_filters = stream_raw.get("filters")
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

    merged = dict(stream_raw)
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


@router.delete("/{id}", status_code=status.HTTP_200_OK)
async def delete_stream(
    id: int,  # noqa: A002
    db: Session = Depends(get_db),
    client: KeitaroClient = Depends(get_keitaro_client),
) -> dict[str, Any]:
    """Удаляет поток в Keitaro."""
    stream_id = id
    try:
        stream_raw = await client.get_stream(stream_id)
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    if not isinstance(stream_raw, dict) or stream_raw.get("id") is None:
        raise HTTPException(status_code=404, detail=f"Поток #{stream_id} не найден")

    campaign_id = int(stream_raw.get("campaign_id") or 0)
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
    stream_id: int,
    action: str,
    db: Session,
    client: KeitaroClient,
) -> StreamStateUpdateResponse:
    try:
        stream_raw = await client.get_stream(stream_id)
    except KeitaroError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    if not isinstance(stream_raw, dict) or stream_raw.get("id") is None:
        raise HTTPException(status_code=404, detail=f"Поток #{stream_id} не найден")

    campaign_id = int(stream_raw.get("campaign_id") or 0)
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


@router.post("/{id}/enable", response_model=StreamStateUpdateResponse)
async def enable_stream(
    id: int,  # noqa: A002
    db: Session = Depends(get_db),
    client: KeitaroClient = Depends(get_keitaro_client),
) -> StreamStateUpdateResponse:
    """Включает поток в Keitaro."""
    return await _set_stream_state(id, "enable", db, client)


@router.post("/{id}/disable", response_model=StreamStateUpdateResponse)
async def disable_stream(
    id: int,  # noqa: A002
    db: Session = Depends(get_db),
    client: KeitaroClient = Depends(get_keitaro_client),
) -> StreamStateUpdateResponse:
    """Ставит поток на паузу в Keitaro."""
    return await _set_stream_state(id, "disable", db, client)

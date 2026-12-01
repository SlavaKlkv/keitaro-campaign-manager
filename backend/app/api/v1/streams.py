"""Роутер операций с потоками Keitaro (/api/v1/streams)."""

import asyncio
from typing import Any

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.database import get_db, log_operation
from app.exceptions import ConflictError, NotFoundError, UpstreamError, ValidationAppError
from app.guarded_client import get_guarded_client, snapshot_versions
from app.keitaro import KeitaroClientProtocol
from app.keitaro_helpers import extract_rows
from app.schemas import (
    StreamCreateRequest,
    StreamInfo,
    StreamStateUpdateResponse,
    StreamUpdateRequest,
)
from app.services.keitaro_ops import (
    build_stream_info,
    build_updated_country_filters,
    extract_country_codes,
    safe_int,
)
from app.services.offers import delete_stream_snapshots

router = APIRouter(prefix="/streams", tags=["streams"])


@router.get("/{id}", response_model=StreamInfo)
async def get_stream_detail(
    id: int,  # noqa: A002
    client: KeitaroClientProtocol = Depends(get_guarded_client),
) -> StreamInfo:
    """Возвращает один поток по ID вместе с фильтрами и офферами."""
    stream_id = id
    stream_raw, offers_raw = await asyncio.gather(
        client.get_stream(stream_id),
        client.list_offers(),
    )

    if not isinstance(stream_raw, dict) or stream_raw.get("id") is None:
        raise NotFoundError(f"Поток #{stream_id} не найден")

    offer_catalog: dict[int, dict[str, Any]] = {
        int(row["id"]): row for row in extract_rows(offers_raw) if row.get("id") is not None
    }
    campaign_id = safe_int(stream_raw.get("campaign_id"), 0) or 0
    return build_stream_info(stream_raw, campaign_id, offer_catalog).model_copy(
        update={"campaign_revision": (await snapshot_versions(client, [campaign_id]))[campaign_id]}
    )


@router.post("", response_model=StreamInfo, status_code=status.HTTP_201_CREATED)
async def create_stream(
    payload: StreamCreateRequest,
    db: AsyncSession = Depends(get_db),
    client: KeitaroClientProtocol = Depends(get_guarded_client),
) -> StreamInfo:
    """Создаёт новый поток (Geo-редирект или поток с оффером) в существующей кампании."""
    settings = get_settings()
    campaign_id = payload.campaign_id
    streams_raw, offers_raw = await asyncio.gather(
        client.list_campaign_streams(campaign_id),
        client.list_offers(),
    )

    existing_streams = extract_rows(streams_raw)
    max_pos = max(
        (pos for s in existing_streams if (pos := safe_int(s.get("position"))) is not None),
        default=0,
    )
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
            raise ValidationAppError(f"Оффер #{payload.offer_id} не найден в Keitaro")
        stream_payload["schema"] = "landings"
        stream_payload["action_type"] = "do_nothing"
        stream_payload["offers"] = [{"offer_id": payload.offer_id, "share": 100, "state": "active"}]
        if payload.country_codes:
            stream_payload["filters"] = [{"name": "country", "mode": "accept", "payload": payload.country_codes}]

    created = await client.create_stream(stream_payload)

    if not isinstance(created, dict) or created.get("id") is None:
        raise UpstreamError("Keitaro не вернул созданный поток")

    stream_id = int(created["id"])
    await log_operation(
        db,
        operation="stream.create",
        resource_type="stream",
        resource_id=stream_id,
        summary=f"Создан поток #{stream_id} '{payload.name}' в кампании #{campaign_id}",
        status="success",
        details={"campaign_id": campaign_id, "stream_type": payload.stream_type},
    )
    return build_stream_info(created, campaign_id, offer_catalog).model_copy(
        update={"campaign_revision": (await snapshot_versions(client, [campaign_id]))[campaign_id]}
    )


@router.put("/{id}", response_model=StreamInfo)
async def update_stream(
    id: int,  # noqa: A002
    payload: StreamUpdateRequest,
    db: AsyncSession = Depends(get_db),
    client: KeitaroClientProtocol = Depends(get_guarded_client),
) -> StreamInfo:
    """Обновляет название, GEO-фильтр и URL редиректа потока."""
    stream_id = id
    stream_raw, offers_raw = await asyncio.gather(
        client.get_stream(stream_id),
        client.list_offers(),
    )

    if not isinstance(stream_raw, dict) or stream_raw.get("id") is None:
        raise NotFoundError(f"Поток #{stream_id} не найден")

    campaign_id = safe_int(stream_raw.get("campaign_id"), 0) or 0
    offer_catalog: dict[int, dict[str, Any]] = {
        int(row["id"]): row for row in extract_rows(offers_raw) if row.get("id") is not None
    }
    revision = (await snapshot_versions(client, [campaign_id]))[campaign_id]

    update_data: dict[str, Any] = {}
    if payload.name is not None and payload.name != str(stream_raw.get("name") or ""):
        update_data["name"] = payload.name

    if payload.redirect_url is not None:
        if stream_raw.get("schema") == "landings":
            raise ConflictError("URL редиректа можно менять только у redirect-потока")
        current_url = str(stream_raw.get("action_payload") or "")
        if payload.redirect_url != current_url:
            update_data["action_payload"] = payload.redirect_url

    if payload.country_codes is not None and payload.country_codes != extract_country_codes(stream_raw):
        update_data["filters"] = build_updated_country_filters(stream_raw, payload.country_codes)

    # Повторное «Сохранить» без правок — без вызова Keitaro и без записи в журнал.
    if not update_data:
        return build_stream_info(stream_raw, campaign_id, offer_catalog).model_copy(
            update={"campaign_revision": revision, "updated": False}
        )

    updated = await client.update_stream(stream_id, update_data)

    merged = dict(stream_raw)
    merged.update(update_data)
    if isinstance(updated, dict):
        merged.update(updated)

    await log_operation(
        db,
        operation="stream.update",
        resource_type="stream",
        resource_id=stream_id,
        summary=f"Обновлён поток #{stream_id} в кампании #{campaign_id}",
        status="success",
        details={"campaign_id": campaign_id, **update_data},
    )
    return build_stream_info(merged, campaign_id, offer_catalog).model_copy(
        update={
            "campaign_revision": (await snapshot_versions(client, [campaign_id]))[campaign_id],
            "updated": True,
        }
    )


@router.delete("/{id}", status_code=status.HTTP_200_OK)
async def delete_stream(
    id: int,  # noqa: A002
    db: AsyncSession = Depends(get_db),
    client: KeitaroClientProtocol = Depends(get_guarded_client),
) -> dict[str, Any]:
    """Удаляет поток в Keitaro и очищает его снимки."""
    stream_id = id
    stream_raw = await client.get_stream(stream_id)

    if not isinstance(stream_raw, dict) or stream_raw.get("id") is None:
        raise NotFoundError(f"Поток #{stream_id} не найден")

    campaign_id = safe_int(stream_raw.get("campaign_id"), 0) or 0
    await client.delete_stream(stream_id)

    await delete_stream_snapshots(db, stream_id)
    await log_operation(
        db,
        operation="stream.delete",
        resource_type="stream",
        resource_id=stream_id,
        summary=f"Удалён поток #{stream_id} из кампании #{campaign_id}",
        status="success",
        details={"campaign_id": campaign_id, "stream_id": stream_id},
    )
    return {
        "deleted": True,
        "campaign_id": campaign_id,
        "stream_id": stream_id,
        "revision": (await snapshot_versions(client, [campaign_id]))[campaign_id],
    }


async def _set_stream_state(
    stream_id: int,
    action: str,
    db: AsyncSession,
    client: KeitaroClientProtocol,
) -> StreamStateUpdateResponse:
    stream_raw = await client.get_stream(stream_id)

    if not isinstance(stream_raw, dict) or stream_raw.get("id") is None:
        raise NotFoundError(f"Поток #{stream_id} не найден")

    campaign_id = safe_int(stream_raw.get("campaign_id"), 0) or 0
    target_state = "active" if action == "enable" else "disabled"
    if action == "enable":
        updated = await client.enable_stream(stream_id)
    else:
        updated = await client.disable_stream(stream_id)

    resolved_state = str(updated.get("state") or target_state) if isinstance(updated, dict) else target_state
    await log_operation(
        db,
        operation=f"stream.{action}",
        resource_type="stream",
        resource_id=stream_id,
        summary=f"Поток #{stream_id} кампании #{campaign_id} переведён в '{resolved_state}'",
        status="success",
        details={"campaign_id": campaign_id, "stream_id": stream_id, "state": resolved_state},
    )
    return StreamStateUpdateResponse(
        revision=(await snapshot_versions(client, [campaign_id]))[campaign_id],
        campaign_id=campaign_id,
        stream_id=stream_id,
        state=resolved_state,
        updated=True,
    )


@router.post("/{id}/enable", response_model=StreamStateUpdateResponse)
async def enable_stream(
    id: int,  # noqa: A002
    db: AsyncSession = Depends(get_db),
    client: KeitaroClientProtocol = Depends(get_guarded_client),
) -> StreamStateUpdateResponse:
    """Включает поток в Keitaro."""
    return await _set_stream_state(id, "enable", db, client)


@router.post("/{id}/disable", response_model=StreamStateUpdateResponse)
async def disable_stream(
    id: int,  # noqa: A002
    db: AsyncSession = Depends(get_db),
    client: KeitaroClientProtocol = Depends(get_guarded_client),
) -> StreamStateUpdateResponse:
    """Ставит поток на паузу в Keitaro."""
    return await _set_stream_state(id, "disable", db, client)

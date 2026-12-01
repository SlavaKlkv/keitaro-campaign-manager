"""Массовые операции: streams."""

import asyncio
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.database import log_operation
from app.guarded_client import validate_write_targets
from app.keitaro import KeitaroClientProtocol, KeitaroError
from app.keitaro_helpers import extract_rows
from app.schemas import (
    BulkStreamUpdateApplyResponse,
    BulkStreamUpdateItem,
    BulkStreamUpdateRequest,
)
from app.services.keitaro_ops import (
    build_updated_country_filters,
    extract_country_codes,
    gather_bounded,
    safe_int,
)


async def collect_stream_update_plan(
    payload: BulkStreamUpdateRequest, client: KeitaroClientProtocol
) -> list[tuple[BulkStreamUpdateItem, dict[str, Any]]]:
    """Собирает план массового обновления URL редиректа и/или GEO-фильтров потоков."""
    unique_cids = list(dict.fromkeys(payload.campaign_ids))

    async def _fetch_campaign_with_streams(cid: int) -> tuple[int, Any, Any]:
        cmp_raw, streams_raw = await asyncio.gather(client.get_campaign(cid), client.list_campaign_streams(cid))
        return (cid, cmp_raw, streams_raw)

    fetched = await gather_bounded([_fetch_campaign_with_streams(cid) for cid in unique_cids], limit=8)
    plan: list[tuple[BulkStreamUpdateItem, dict[str, Any]]] = []
    for cid, cmp_raw, streams_raw in fetched:
        cname = str(cmp_raw.get("name") or f"Campaign #{cid}") if isinstance(cmp_raw, dict) else f"Campaign #{cid}"
        for stream in extract_rows(streams_raw):
            sid = safe_int(stream.get("id"))
            if sid is None or stream.get("state") == "deleted":
                continue
            sname = str(stream.get("name") or f"Stream #{sid}")
            schema_name = str(stream.get("schema") or "")
            old_url = str(stream.get("action_payload") or "") if schema_name != "landings" else None
            old_countries = extract_country_codes(stream)
            update_body: dict[str, Any] = {}
            new_url = old_url
            if payload.redirect_url and schema_name != "landings" and (old_url != payload.redirect_url):
                update_body["action_payload"] = payload.redirect_url
                new_url = payload.redirect_url
            new_countries = list(old_countries)
            if payload.add_countries or payload.remove_countries:
                if old_countries or schema_name != "landings":
                    for code in payload.add_countries:
                        if code not in new_countries:
                            new_countries.append(code)
                    new_countries = [c for c in new_countries if c not in payload.remove_countries]
                    if new_countries != old_countries:
                        update_body["filters"] = build_updated_country_filters(stream, new_countries)
            if update_body:
                plan.append(
                    (
                        BulkStreamUpdateItem(
                            campaign_id=cid,
                            campaign_name=cname,
                            stream_id=sid,
                            stream_name=sname,
                            schema_name=schema_name or None,
                            old_redirect_url=old_url,
                            new_redirect_url=new_url,
                            old_countries=old_countries,
                            new_countries=new_countries,
                            status="pending",
                        ),
                        update_body,
                    )
                )
    return plan


async def apply_bulk_stream_update_service(
    payload: BulkStreamUpdateRequest, db: AsyncSession, client: KeitaroClientProtocol
) -> BulkStreamUpdateApplyResponse:
    """Применяет массовое обновление URL редиректа и/или GEO-фильтров потоков."""
    plan = await collect_stream_update_plan(payload, client)

    await validate_write_targets(client, [item.campaign_id for item, _ in plan])

    async def _update_one(item: BulkStreamUpdateItem, update_body: dict[str, Any]) -> BulkStreamUpdateItem:
        try:
            await client.update_stream(item.stream_id, update_body)
            return item.model_copy(update={"status": "success"})
        except KeitaroError as exc:
            return item.model_copy(update={"status": "error", "error": exc.message})

    results = await gather_bounded([_update_one(item, body) for item, body in plan], limit=5)
    succeeded = sum(1 for r in results if r.status == "success")
    failed = len(results) - succeeded
    await log_operation(
        db,
        operation="bulk.stream.update",
        resource_type="stream",
        resource_id=None,
        summary=f"[Bulk] Обновление фильтров/URL потоков: успешно {succeeded} из {len(results)}",
        status="success" if failed == 0 else "error",
        details={
            "campaign_ids": payload.campaign_ids,
            "redirect_url": payload.redirect_url,
            "add_countries": payload.add_countries,
            "remove_countries": payload.remove_countries,
            "succeeded": succeeded,
            "failed": failed,
        },
    )
    return BulkStreamUpdateApplyResponse(total=len(results), succeeded=succeeded, failed=failed, results=results)

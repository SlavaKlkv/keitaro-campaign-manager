"""Массовые операции: domains."""

import asyncio

from sqlalchemy.ext.asyncio import AsyncSession

from app.database import log_operation
from app.exceptions import ValidationAppError
from app.guarded_client import validate_write_targets
from app.keitaro import KeitaroClientProtocol, KeitaroError
from app.keitaro_helpers import extract_rows
from app.schemas import (
    BulkDomainSwapApplyResponse,
    BulkDomainSwapItem,
    BulkDomainSwapRequest,
)
from app.services.keitaro_ops import (
    fetch_all_campaigns,
    gather_bounded,
    safe_int,
)


async def collect_domain_swap_plan(
    payload: BulkDomainSwapRequest, client: KeitaroClientProtocol
) -> tuple[str, list[BulkDomainSwapItem]]:
    """Формирует список кампаний для массовой смены домена."""
    all_campaigns, domains_raw = await asyncio.gather(fetch_all_campaigns(client), client.list_domains())
    domain_map: dict[int, str] = {
        int(d["id"]): str(d.get("name") or f"Domain #{d['id']}")
        for d in extract_rows(domains_raw)
        if d.get("id") is not None
    }
    if payload.source_domain_id not in domain_map:
        raise ValidationAppError(f"Исходный домен #{payload.source_domain_id} не найден")
    if payload.target_domain_id not in domain_map:
        raise ValidationAppError(f"Целевой домен #{payload.target_domain_id} не найден")
    target_domain_name = domain_map[payload.target_domain_id]
    source_domain_name = domain_map[payload.source_domain_id]
    allowed_ids = set(payload.campaign_ids) if payload.campaign_ids else None
    items: list[BulkDomainSwapItem] = []
    for row in all_campaigns:
        cid = int(row["id"])
        if allowed_ids is not None and cid not in allowed_ids:
            continue
        row_domain_id = safe_int(row.get("domain_id"))
        if row_domain_id != payload.source_domain_id:
            continue
        items.append(
            BulkDomainSwapItem(
                campaign_id=cid,
                campaign_name=str(row.get("name") or f"Campaign #{cid}"),
                old_domain_id=row_domain_id,
                old_domain_name=str(row.get("domain") or source_domain_name),
                new_domain_id=payload.target_domain_id,
                new_domain_name=target_domain_name,
                status="pending",
            )
        )
    return (target_domain_name, items)


async def apply_bulk_domain_swap_service(
    payload: BulkDomainSwapRequest, db: AsyncSession, client: KeitaroClientProtocol
) -> BulkDomainSwapApplyResponse:
    """Применяет массовую замену домена через PUT /campaigns/{id}."""
    target_domain_name, items = await collect_domain_swap_plan(payload, client)

    await validate_write_targets(client, [item.campaign_id for item in items])

    async def _swap_one(item: BulkDomainSwapItem) -> BulkDomainSwapItem:
        try:
            await client.update_campaign(item.campaign_id, {"domain_id": payload.target_domain_id})
            return item.model_copy(update={"status": "success"})
        except KeitaroError as exc:
            return item.model_copy(update={"status": "error", "error": exc.message})

    results = await gather_bounded([_swap_one(item) for item in items], limit=5)
    succeeded = sum(1 for r in results if r.status == "success")
    failed = len(results) - succeeded
    await log_operation(
        db,
        operation="bulk.domain.swap",
        resource_type="campaign",
        resource_id=None,
        summary=(
            f"[Bulk] Смена домена #{payload.source_domain_id} → "
            f"#{payload.target_domain_id}: успешно {succeeded} из {len(results)}"
        ),
        status="success" if failed == 0 else "error",
        details={
            "source_domain_id": payload.source_domain_id,
            "target_domain_id": payload.target_domain_id,
            "succeeded": succeeded,
            "failed": failed,
        },
    )
    return BulkDomainSwapApplyResponse(
        source_domain_id=payload.source_domain_id,
        target_domain_id=payload.target_domain_id,
        target_domain_name=target_domain_name,
        total=len(results),
        succeeded=succeeded,
        failed=failed,
        results=results,
    )

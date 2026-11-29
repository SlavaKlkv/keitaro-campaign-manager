"""Массовые операции: cleanup."""

from sqlalchemy.ext.asyncio import AsyncSession

from app.database import log_operation
from app.guarded_client import validate_write_targets
from app.keitaro import KeitaroClientProtocol, KeitaroError
from app.schemas import (
    BulkCampaignCleanupApplyResponse,
    BulkCampaignCleanupItem,
    BulkCampaignCleanupRequest,
)
from app.services.keitaro_ops import (
    fetch_all_campaigns,
    gather_bounded,
)
from app.services.offers import (
    delete_campaign_snapshots,
)


async def collect_cleanup_plan(
    payload: BulkCampaignCleanupRequest, client: KeitaroClientProtocol
) -> list[BulkCampaignCleanupItem]:
    """Подбирает не-удалённые кампании, подходящие под заданный префикс имени."""
    all_campaigns = await fetch_all_campaigns(client)
    prefix_lower = payload.prefix.lower()
    allowed_ids = set(payload.campaign_ids) if payload.campaign_ids else None
    matched: list[BulkCampaignCleanupItem] = []
    for row in all_campaigns:
        cid = int(row["id"])
        cname = str(row.get("name") or "")
        if not cname.lower().startswith(prefix_lower):
            continue
        if allowed_ids is not None and cid not in allowed_ids:
            continue
        matched.append(
            BulkCampaignCleanupItem(
                campaign_id=cid, campaign_name=cname, state=row.get("state"), group=row.get("group"), status="pending"
            )
        )
    return matched


async def apply_bulk_campaign_cleanup_service(
    payload: BulkCampaignCleanupRequest, db: AsyncSession, client: KeitaroClientProtocol
) -> BulkCampaignCleanupApplyResponse:
    """Удаляет тестовые кампании, соответствующие префиксу (с защитой по префиксу)."""
    matched = await collect_cleanup_plan(payload, client)

    await validate_write_targets(client, [item.campaign_id for item in matched])

    async def _delete_one(item: BulkCampaignCleanupItem) -> BulkCampaignCleanupItem:
        try:
            await client.delete_campaign(item.campaign_id)
            return item.model_copy(update={"status": "success"})
        except KeitaroError as exc:
            return item.model_copy(update={"status": "error", "error": exc.message})

    results = await gather_bounded([_delete_one(item) for item in matched], limit=5)
    for res in results:
        if res.status == "success":
            await delete_campaign_snapshots(db, res.campaign_id)
    succeeded = sum(1 for r in results if r.status == "success")
    failed = len(results) - succeeded
    await log_operation(
        db,
        operation="bulk.campaign.cleanup",
        resource_type="campaign",
        resource_id=None,
        summary=f"[Bulk] Уборка кампаний с префиксом '{payload.prefix}': удалено {succeeded} из {len(results)}",
        status="success" if failed == 0 else "error",
        details={"prefix": payload.prefix, "succeeded": succeeded, "failed": failed},
    )
    return BulkCampaignCleanupApplyResponse(
        prefix=payload.prefix, total=len(results), succeeded=succeeded, failed=failed, results=results
    )

"""Массовые операции: state."""

from sqlalchemy.ext.asyncio import AsyncSession

from app.database import log_operation
from app.guarded_client import validate_write_targets
from app.keitaro import KeitaroClientProtocol, KeitaroError
from app.schemas import (
    BulkCampaignStateItem,
    BulkCampaignStateRequest,
    BulkCampaignStateResponse,
)
from app.services.keitaro_ops import (
    fetch_all_campaigns,
    gather_bounded,
)


async def bulk_update_campaign_state_service(
    payload: BulkCampaignStateRequest, db: AsyncSession, client: KeitaroClientProtocol
) -> BulkCampaignStateResponse:
    """Массово включает или ставит на паузу выбранные кампании."""
    try:
        all_campaigns = await fetch_all_campaigns(client)
        name_by_id = {int(r["id"]): str(r.get("name") or f"Campaign #{r['id']}") for r in all_campaigns}
    except KeitaroError:
        name_by_id = {}
    unique_ids = list(dict.fromkeys(payload.campaign_ids))
    await validate_write_targets(client, [cid for cid in unique_ids if cid in name_by_id])
    target_state = "active" if payload.action == "enable" else "disabled"

    async def _toggle_one(cid: int) -> BulkCampaignStateItem:
        cname = name_by_id.get(cid)
        try:
            if payload.action == "enable":
                res = await client.enable_campaign(cid)
            else:
                res = await client.disable_campaign(cid)
            resolved_state = str(res.get("state") or target_state) if isinstance(res, dict) else target_state
            return BulkCampaignStateItem(campaign_id=cid, campaign_name=cname, status="success", state=resolved_state)
        except KeitaroError as exc:
            return BulkCampaignStateItem(campaign_id=cid, campaign_name=cname, status="error", error=exc.message)

    results = await gather_bounded([_toggle_one(cid) for cid in unique_ids], limit=5)
    succeeded = sum(1 for r in results if r.status == "success")
    failed = len(results) - succeeded
    await log_operation(
        db,
        operation=f"bulk.campaign.{payload.action}",
        resource_type="campaign",
        resource_id=None,
        summary=f"[Bulk] Статус '{target_state}': успешно {succeeded} из {len(results)}",
        status="success" if failed == 0 else "error",
        details={"campaign_ids": unique_ids, "succeeded": succeeded, "failed": failed},
    )
    return BulkCampaignStateResponse(
        action=payload.action, total=len(results), succeeded=succeeded, failed=failed, results=results
    )

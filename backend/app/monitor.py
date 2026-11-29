"""Фоновый и ручной Health-мониторинг кампаний с отправкой алертов в Webhook / Telegram."""

import asyncio
import contextlib
import logging
from typing import Any

import httpx
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import SessionLocal, log_operation
from app.demo_keitaro import DemoKeitaroClient, get_demo_keitaro_client
from app.health_audit import audit_campaign_streams
from app.keitaro import KeitaroClient, KeitaroError
from app.keitaro_helpers import extract_rows
from app.schemas import HealthNotifyCampaignPreview, HealthNotifyResponse

logger = logging.getLogger(__name__)


def _format_alert_text(previews: list[HealthNotifyCampaignPreview], total_checked: int) -> str:
    if not previews:
        return f"KT Studio Health Audit: проверено {total_checked} кампаний, проблем не обнаружено."
    lines = [
        f"KT Studio Health Audit: {len(previews)} из {total_checked} кампаний требуют внимания:",
    ]
    for item in previews[:15]:
        lines.append(f"• #{item.campaign_id} {item.campaign_name} [{item.status}]: {'; '.join(item.issues)}")
    if len(previews) > 15:
        lines.append(f"...и ещё {len(previews) - 15} кампаний.")
    return "\n".join(lines)


async def send_health_alerts(
    previews: list[HealthNotifyCampaignPreview],
    total_checked: int,
    settings: Settings,
) -> tuple[list[str], list[str]]:
    """Отправляет отчёт о здоровье кампаний в настроенные Webhook и/или Telegram-каналы."""
    delivered: list[str] = []
    errors: list[str] = []
    text = _format_alert_text(previews, total_checked)

    webhook_url = settings.alert_webhook_url.strip()
    if webhook_url:
        try:
            async with httpx.AsyncClient(timeout=10.0) as http:
                resp = await http.post(
                    webhook_url,
                    json={
                        "checked_campaigns": total_checked,
                        "unhealthy_campaigns": len(previews),
                        "message": text,
                        "issues": [p.model_dump() for p in previews],
                    },
                )
                resp.raise_for_status()
            delivered.append("webhook")
        except Exception as exc:
            errors.append(f"webhook: {exc}")

    bot_token = settings.alert_telegram_bot_token.get_secret_value().strip()
    chat_id = settings.alert_telegram_chat_id.strip()
    if bot_token and chat_id:
        try:
            async with httpx.AsyncClient(timeout=10.0) as http:
                resp = await http.post(
                    f"https://api.telegram.org/bot{bot_token}/sendMessage",
                    json={"chat_id": chat_id, "text": text},
                )
                resp.raise_for_status()
            delivered.append("telegram")
        except Exception as exc:
            errors.append(f"telegram: {exc}")

    return delivered, errors


async def run_health_audit_and_notify(
    client: KeitaroClient | DemoKeitaroClient,
    db: Session,
    settings: Settings,
    *,
    manual: bool = False,
) -> HealthNotifyResponse:
    """Проверяет потоки всех не-удалённых кампаний и при необходимости отправляет алерты."""
    campaigns_raw, offers_raw = await asyncio.gather(
        client.list_campaigns(limit=500, offset=0),
        client.list_offers(),
    )
    offer_catalog: dict[int, dict[str, Any]] = {
        int(row["id"]): row for row in extract_rows(offers_raw) if row.get("id") is not None
    }
    campaigns = [
        row for row in extract_rows(campaigns_raw) if row.get("id") is not None and row.get("state") != "deleted"
    ]

    semaphore = asyncio.Semaphore(8)

    async def _audit_single(cmp_row: dict[str, Any]) -> HealthNotifyCampaignPreview | None:
        cid = int(cmp_row["id"])
        cname = str(cmp_row.get("name") or f"Campaign #{cid}")
        async with semaphore:
            try:
                streams_raw = await client.list_campaign_streams(cid)
            except KeitaroError as exc:
                return HealthNotifyCampaignPreview(
                    campaign_id=cid,
                    campaign_name=cname,
                    status="error",
                    issues=[f"Не удалось получить потоки кампании #{cid}: {exc.message}"],
                )
        summary = audit_campaign_streams(extract_rows(streams_raw), offer_catalog)
        if summary.status != "ok" and summary.issues:
            return HealthNotifyCampaignPreview(
                campaign_id=cid,
                campaign_name=cname,
                status=summary.status,
                issues=[issue.message for issue in summary.issues],
            )
        return None

    audit_results = await asyncio.gather(*(_audit_single(cmp_row) for cmp_row in campaigns))
    previews: list[HealthNotifyCampaignPreview] = [item for item in audit_results if item is not None]

    delivered: list[str] = []
    errors: list[str] = []
    if previews or manual:
        delivered, errors = await send_health_alerts(previews, len(campaigns), settings)

    if manual or delivered or errors:
        log_operation(
            db,
            operation="health.notify",
            resource_type="campaign",
            resource_id=None,
            summary=(
                f"[Health Monitor] Проверено {len(campaigns)} кампаний, "
                f"с проблемами: {len(previews)}, каналы: {', '.join(delivered) or 'нет'}"
            ),
            status="success" if not errors else "error",
            details={
                "checked_campaigns": len(campaigns),
                "unhealthy_campaigns": len(previews),
                "delivered_channels": delivered,
                "errors": errors,
            },
        )

    return HealthNotifyResponse(
        checked_campaigns=len(campaigns),
        unhealthy_campaigns=len(previews),
        delivered_channels=delivered,
        errors=errors,
        issues_preview=previews,
    )


async def health_monitor_loop(interval_seconds: int) -> None:
    """Фоновый цикл периодической проверки здоровья кампаний."""
    while True:
        await asyncio.sleep(interval_seconds)
        settings = get_settings()
        try:
            if settings.demo_mode:
                client: KeitaroClient | DemoKeitaroClient = get_demo_keitaro_client()
                with SessionLocal() as db:
                    await run_health_audit_and_notify(client, db, settings, manual=False)
            elif settings.keitaro_base_url and settings.keitaro_api_key.get_secret_value():
                async with KeitaroClient(settings) as live_client:
                    with SessionLocal() as db:
                        await run_health_audit_and_notify(live_client, db, settings, manual=False)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.warning("Ошибка фонового Health-мониторинга: %s", exc)


async def stop_background_task(task: asyncio.Task[None] | None) -> None:
    """Корректно отменяет фоновую задачу мониторинга при остановке сервера."""
    if task is None:
        return
    task.cancel()
    with contextlib.suppress(asyncio.CancelledError):
        await task

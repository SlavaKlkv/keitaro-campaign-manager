"""Фоновый и ручной Health-мониторинг кампаний с отправкой алертов в Webhook / Telegram."""

import asyncio
from collections.abc import Sequence
import contextlib
import logging
from typing import Any
from urllib.parse import urlsplit

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings, get_settings
from app.database import SessionLocal, log_operation
from app.demo_keitaro import get_demo_keitaro_client
from app.health_audit import audit_campaign_streams
from app.keitaro import KeitaroClient, KeitaroClientProtocol, KeitaroError
from app.keitaro_helpers import extract_rows
from app.profiles import current_profile_id, list_configured_profiles
from app.schemas import HealthNotifyCampaignPreview, HealthNotifyResponse
from app.services.keitaro_ops import fetch_all_campaigns, gather_bounded

logger = logging.getLogger(__name__)


def _sanitize_error_message(exc: Exception, secrets_to_mask: Sequence[str] = ()) -> str:
    """Маскирует секреты и URL-токены в тексте ошибки перед записью в ответ/журнал."""
    if isinstance(exc, httpx.HTTPStatusError):
        return f"HTTP {exc.response.status_code}"
    text = str(exc) or type(exc).__name__
    for secret in secrets_to_mask:
        if secret:
            text = text.replace(secret, "***")
    return text[:200]


def _extract_webhook_secrets(webhook_url: str) -> list[str]:
    """Извлекает чувствительные фрагменты из URL вебхука (пароль, query-параметры)."""
    if not webhook_url:
        return []
    parts = urlsplit(webhook_url)
    secrets_list: list[str] = []
    if parts.password:
        secrets_list.append(parts.password)
    if parts.query:
        secrets_list.append(parts.query)
    return secrets_list


def _format_alert_text(
    previews: list[HealthNotifyCampaignPreview],
    total_checked: int,
    profile_name: str | None = None,
) -> str:
    prefix = f"[{profile_name}] " if profile_name else ""
    if not previews:
        return f"KT Studio Health Audit {prefix}: проверено {total_checked} кампаний, проблем не обнаружено."
    lines = [
        f"KT Studio Health Audit {prefix}: {len(previews)} из {total_checked} кампаний требуют внимания:",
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
    *,
    profile_name: str | None = None,
) -> tuple[list[str], list[str]]:
    """Отправляет отчёт о здоровье кампаний в настроенные Webhook и/или Telegram-каналы."""
    delivered: list[str] = []
    errors: list[str] = []
    text = _format_alert_text(previews, total_checked, profile_name=profile_name)

    webhook_url = settings.alert_webhook_url.strip()
    bot_token = settings.alert_telegram_bot_token.get_secret_value().strip()
    chat_id = settings.alert_telegram_chat_id.strip()

    if not webhook_url and not (bot_token and chat_id):
        return delivered, errors

    webhook_secrets = _extract_webhook_secrets(webhook_url)
    async with httpx.AsyncClient(timeout=10.0) as http:
        if webhook_url:
            try:
                resp = await http.post(
                    webhook_url,
                    json={
                        "profile": profile_name,
                        "checked_campaigns": total_checked,
                        "unhealthy_campaigns": len(previews),
                        "message": text,
                        "issues": [p.model_dump() for p in previews],
                    },
                )
                resp.raise_for_status()
                delivered.append("webhook")
            except Exception as exc:
                errors.append(f"webhook: {_sanitize_error_message(exc, webhook_secrets)}")

        if bot_token and chat_id:
            try:
                resp = await http.post(
                    f"https://api.telegram.org/bot{bot_token}/sendMessage",
                    json={"chat_id": chat_id, "text": text},
                )
                resp.raise_for_status()
                delivered.append("telegram")
            except Exception as exc:
                errors.append(f"telegram: {_sanitize_error_message(exc, [bot_token])}")

    return delivered, errors


async def run_health_audit_and_notify(
    client: KeitaroClientProtocol,
    db: AsyncSession,
    settings: Settings,
    *,
    manual: bool = False,
    profile_name: str | None = None,
    actor: str | None = None,
) -> HealthNotifyResponse:
    """Проверяет потоки всех не-удалённых кампаний и при необходимости отправляет алерты."""
    campaigns, offers_raw = await asyncio.gather(
        fetch_all_campaigns(client),
        client.list_offers(),
    )
    offer_catalog: dict[int, dict[str, Any]] = {
        int(row["id"]): row for row in extract_rows(offers_raw) if row.get("id") is not None
    }

    async def _audit_one(cmp_row: dict[str, Any]) -> HealthNotifyCampaignPreview | None:
        cid = int(cmp_row["id"])
        cname = str(cmp_row.get("name") or f"Campaign #{cid}")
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

    checked = await gather_bounded([_audit_one(cmp_row) for cmp_row in campaigns], limit=8)
    previews = [item for item in checked if item is not None]

    delivered: list[str] = []
    errors: list[str] = []
    if previews or manual:
        delivered, errors = await send_health_alerts(
            previews,
            len(campaigns),
            settings,
            profile_name=profile_name,
        )

    if manual or delivered or errors:
        resolved_actor = actor if actor is not None else (None if manual else "system:health_monitor")
        profile_suffix = f" ({profile_name})" if profile_name else ""
        await log_operation(
            db,
            operation="health.notify",
            resource_type="campaign",
            resource_id=None,
            summary=(
                f"[Health Monitor{profile_suffix}] Проверено {len(campaigns)} кампаний, "
                f"с проблемами: {len(previews)}, каналы: {', '.join(delivered) or 'нет'}"
            ),
            status="success" if not errors else "error",
            actor=resolved_actor,
            details={
                "profile": profile_name,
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
    """Фоновый цикл периодической проверки здоровья кампаний по всем активным профилям."""
    while True:
        await asyncio.sleep(interval_seconds)
        settings = get_settings()
        profiles = list_configured_profiles(settings)
        multi = len(profiles) > 1
        for profile in profiles:
            profile_label = profile.name if multi else None
            token = current_profile_id.set(profile.id)
            try:
                if profile.demo_mode:
                    demo_client = get_demo_keitaro_client(profile.id)
                    async with SessionLocal() as db:
                        await run_health_audit_and_notify(
                            demo_client,
                            db,
                            settings,
                            manual=False,
                            profile_name=profile_label,
                        )
                elif profile.base_url and profile.api_key:
                    async with KeitaroClient(
                        settings,
                        base_url=profile.base_url,
                        api_key=profile.api_key,
                    ) as live_client:
                        async with SessionLocal() as db:
                            await run_health_audit_and_notify(
                                live_client,
                                db,
                                settings,
                                manual=False,
                                profile_name=profile_label,
                            )
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.warning("Ошибка фонового Health-мониторинга (%s): %s", profile.id, exc)
            finally:
                current_profile_id.reset(token)


async def stop_background_task(task: asyncio.Task[None] | None) -> None:
    """Корректно отменяет фоновую задачу мониторинга при остановке сервера."""
    if task is None:
        return
    task.cancel()
    with contextlib.suppress(asyncio.CancelledError):
        await task

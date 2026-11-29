"""Управление профилями трекеров Keitaro (multi-workspace)."""

from contextvars import ContextVar
from dataclasses import dataclass
from functools import lru_cache
import json
import logging

from fastapi import HTTPException

from app.config import Settings

logger = logging.getLogger(__name__)

current_profile_id: ContextVar[str] = ContextVar("current_profile_id", default="")


@dataclass(frozen=True)
class KeitaroProfile:
    """Конфигурация одного инстанса Keitaro."""

    id: str
    name: str
    base_url: str
    api_key: str
    demo_mode: bool = False
    is_default: bool = False


def get_active_profile_id() -> str:
    """Возвращает нормализованный идентификатор активного профиля (по умолчанию 'default')."""
    return current_profile_id.get().strip() or "default"


@lru_cache(maxsize=16)
def _parse_profiles_cached(
    raw_json: str,
    demo_mode: bool,
    default_base_url: str,
    default_api_key: str,
) -> tuple[KeitaroProfile, ...]:
    """Кэшированный разбор списка профилей из конфигурации."""
    default_profile = KeitaroProfile(
        id="default",
        name="Demo Mode" if demo_mode else "Default",
        base_url=default_base_url or ("https://demo.keitaro.local" if demo_mode else ""),
        api_key=default_api_key,
        demo_mode=demo_mode,
        is_default=True,
    )
    profiles: list[KeitaroProfile] = [default_profile]
    stripped = raw_json.strip()
    if not stripped:
        return tuple(profiles)

    try:
        parsed = json.loads(stripped)
    except ValueError as exc:
        logger.warning("Не удалось разобрать KEITARO_PROFILES_JSON: %s", exc)
        return tuple(profiles)

    if not isinstance(parsed, list):
        logger.warning("KEITARO_PROFILES_JSON должен быть JSON-массивом, получено: %s", type(parsed).__name__)
        return tuple(profiles)

    seen_ids = {"default"}
    for item in parsed:
        if not isinstance(item, dict):
            continue
        pid = str(item.get("id") or "").strip()
        if not pid or pid in seen_ids:
            continue
        seen_ids.add(pid)
        profiles.append(
            KeitaroProfile(
                id=pid,
                name=str(item.get("name") or pid),
                base_url=Settings.normalize_keitaro_base_url(str(item.get("base_url") or "")),
                api_key=str(item.get("api_key") or ""),
                demo_mode=bool(item.get("demo_mode", False)),
                is_default=False,
            )
        )
    return tuple(profiles)


def list_configured_profiles(settings: Settings) -> list[KeitaroProfile]:
    """Возвращает список профилей из KEITARO_PROFILES_JSON с обязательным default-профилем."""
    return list(
        _parse_profiles_cached(
            settings.keitaro_profiles_json,
            settings.demo_mode,
            settings.keitaro_base_url,
            settings.keitaro_api_key.get_secret_value(),
        )
    )


def resolve_profile(settings: Settings, profile_id: str | None = None) -> KeitaroProfile:
    """Находит профиль по ID (или из ContextVar) либо возвращает default."""
    requested = (profile_id if profile_id is not None else current_profile_id.get()).strip()
    profiles = list_configured_profiles(settings)
    if not requested:
        return profiles[0]
    for profile in profiles:
        if profile.id == requested:
            return profile
    raise HTTPException(status_code=404, detail=f"Профиль Keitaro '{requested}' не найден")

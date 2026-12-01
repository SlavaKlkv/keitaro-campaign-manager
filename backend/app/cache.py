"""In-memory кэш справочников Keitaro с настраиваемым TTL и поддержкой нескольких профилей."""

from dataclasses import dataclass
from datetime import UTC, datetime
import time
from typing import Any


@dataclass
class _CacheEntry:
    """Элемент кэша со временем создания и истечения."""

    key: str
    value: Any
    cached_at: datetime
    expires_at: float


class MetaCache:
    """TTL-кэш справочников /api/v1/meta с независимыми слотами по ключам профилей."""

    def __init__(self, max_entries: int = 64) -> None:
        self._max_entries = max(1, max_entries)
        self._entries: dict[str, _CacheEntry] = {}

    def _evict_expired(self, now_monotonic: float) -> None:
        expired_keys = [key for key, entry in self._entries.items() if now_monotonic >= entry.expires_at]
        for key in expired_keys:
            self._entries.pop(key, None)

    def get(self, key: str) -> tuple[Any, datetime] | None:
        """Возвращает сохранённое значение и время кэширования, если TTL ещё не истёк."""
        entry = self._entries.get(key)
        if entry is None:
            return None
        if time.monotonic() >= entry.expires_at:
            self._entries.pop(key, None)
            return None
        return entry.value, entry.cached_at

    def set(self, key: str, value: Any, ttl_seconds: int) -> datetime:
        """Сохраняет значение в кэш на указанный TTL и возвращает timestamp."""
        now = datetime.now(UTC)
        if ttl_seconds <= 0:
            self._entries.pop(key, None)
            return now

        now_monotonic = time.monotonic()
        self._evict_expired(now_monotonic)
        if key not in self._entries and len(self._entries) >= self._max_entries:
            oldest_key = next(iter(self._entries))
            self._entries.pop(oldest_key, None)

        self._entries[key] = _CacheEntry(
            key=key,
            value=value,
            cached_at=now,
            expires_at=now_monotonic + ttl_seconds,
        )
        return now

    def invalidate(self, key: str | None = None) -> None:
        """Принудительно очищает указанный ключ или весь кэш справочников."""
        if key is None:
            self._entries.clear()
        else:
            self._entries.pop(key, None)


meta_cache = MetaCache()

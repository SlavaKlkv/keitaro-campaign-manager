"""Unit-тесты in-memory MetaCache."""

from app.cache import meta_cache


def test_meta_cache_isolates_multiple_profile_keys() -> None:
    """Мульти-слотовый MetaCache хранит несколько ключей одновременно без вытеснения."""
    meta_cache.invalidate()
    try:
        meta_cache.set("profile_a:live", {"id": 1}, ttl_seconds=60)
        meta_cache.set("profile_b:demo", {"id": 2}, ttl_seconds=60)

        cached_a = meta_cache.get("profile_a:live")
        cached_b = meta_cache.get("profile_b:demo")
        assert cached_a is not None and cached_a[0] == {"id": 1}
        assert cached_b is not None and cached_b[0] == {"id": 2}

        meta_cache.invalidate("profile_a:live")
        assert meta_cache.get("profile_a:live") is None
        assert meta_cache.get("profile_b:demo") is not None
    finally:
        meta_cache.invalidate()

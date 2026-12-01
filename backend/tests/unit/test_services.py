"""Unit-тесты доменных сервисов, кэша, ретраев клиента Keitaro и безопасности."""

import time

import httpx
from pydantic import SecretStr
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.requests import Request

from app.auth import resolve_actor, verify_basic_auth_header
from app.cache import MetaCache
from app.config import Settings
from app.keitaro import KeitaroClient, KeitaroError
from app.models import StreamOfferSnapshot
from app.monitor import send_health_alerts
from app.schemas import HealthNotifyCampaignPreview
from app.services.keitaro_ops import (
    apply_campaign_name_prefix,
    build_stream_info,
    build_updated_country_filters,
    escape_like,
    extract_country_codes,
    fetch_all_campaigns,
    gather_bounded,
    normalize_stream_offers,
    parse_optional_float,
    parse_optional_int,
    safe_int,
    sanitize_csv_cell,
    to_campaign_summary,
)
from app.services.offers import compute_stream_replacement, redistribute_shares_to_100, upsert_stream_snapshots


def _make_settings(**overrides: object) -> Settings:
    return Settings(
        keitaro_base_url="https://keitaro.example.com",
        keitaro_api_key=SecretStr("secret-key"),
        _env_file=None,  # type: ignore[call-arg]
        **overrides,  # type: ignore[arg-type]
    )


async def test_upsert_stream_snapshots_deduplicates_and_isolates_by_profile(db_session: AsyncSession) -> None:
    """Дубликаты offer_id в before+after не вызывают IntegrityError и изолируются по profile_id."""
    await upsert_stream_snapshots(
        db_session,
        campaign_id=10,
        stream_id=502,
        profile_id="prod",
        offers=[
            {"offer_id": 18001, "name": "Old Name", "share": 50},
            {"offer_id": 18002, "name": "Offer B", "share": 50},
            {"offer_id": 18001, "name": "New Name", "share": 70},
            {"offer_id": 18003, "name": "Offer C", "share": 30},
        ],
    )
    await upsert_stream_snapshots(
        db_session,
        campaign_id=10,
        stream_id=502,
        profile_id="stage",
        offers=[{"offer_id": 18001, "name": "Stage Name", "share": 100}],
    )

    prod_rows = (
        await db_session.scalars(
            select(StreamOfferSnapshot)
            .where(StreamOfferSnapshot.profile_id == "prod", StreamOfferSnapshot.stream_id == 502)
            .order_by(StreamOfferSnapshot.offer_id)
        )
    ).all()
    stage_rows = (
        await db_session.scalars(
            select(StreamOfferSnapshot).where(
                StreamOfferSnapshot.profile_id == "stage", StreamOfferSnapshot.stream_id == 502
            )
        )
    ).all()

    assert [(r.offer_id, r.offer_name, r.last_share) for r in prod_rows] == [
        (18001, "New Name", 70),
        (18002, "Offer B", 50),
        (18003, "Offer C", 30),
    ]
    assert len(stage_rows) == 1
    assert stage_rows[0].offer_name == "Stage Name"


def test_meta_cache_multi_key_ttl_and_eviction() -> None:
    """MetaCache хранит независимые ключи профилей, учитывает TTL, max_entries и invalidate."""
    cache = MetaCache(max_entries=2)
    cache.set("p1", {"v": 1}, ttl_seconds=60)
    cache.set("p2", {"v": 2}, ttl_seconds=60)
    assert cache.get("p1") is not None
    assert cache.get("p2") is not None

    cache.set("p3", {"v": 3}, ttl_seconds=60)
    assert cache.get("p1") is None
    assert cache.get("p2") is not None
    assert cache.get("p3") is not None

    cache.invalidate("p2")
    assert cache.get("p2") is None
    assert cache.get("p3") is not None

    cache.set("short", {"v": 4}, ttl_seconds=1)
    entry = cache._entries["short"]
    entry.expires_at = time.monotonic() - 0.1
    assert cache.get("short") is None

    cache.invalidate()
    assert cache.get("p3") is None


async def test_keitaro_client_retries_get_only_and_respects_retry_after() -> None:
    """Клиент повторяет GET при 503/429/ConnectError, но не повторяет POST."""
    get_attempts = 0

    def get_handler(request: httpx.Request) -> httpx.Response:
        nonlocal get_attempts
        get_attempts += 1
        if get_attempts == 1:
            raise httpx.ConnectError("temporary reset", request=request)
        if get_attempts == 2:
            return httpx.Response(429, headers={"Retry-After": "0"}, json={"message": "Rate limit"})
        if get_attempts == 3:
            return httpx.Response(503, json={"message": "Unavailable"})
        return httpx.Response(200, json=[{"id": 1}])

    async with KeitaroClient(
        _make_settings(),
        transport=httpx.MockTransport(get_handler),
        max_retries=3,
        retry_backoff_seconds=0.0,
    ) as client:
        data = await client.list_domains()
    assert data == [{"id": 1}]
    assert get_attempts == 4

    post_attempts = 0

    def post_handler(_request: httpx.Request) -> httpx.Response:
        nonlocal post_attempts
        post_attempts += 1
        return httpx.Response(503, json={"message": "Unavailable"})

    async with KeitaroClient(
        _make_settings(),
        transport=httpx.MockTransport(post_handler),
        max_retries=3,
        retry_backoff_seconds=0.0,
    ) as client:
        with pytest.raises(KeitaroError):
            await client.create_campaign({"name": "NoRetry"})
    assert post_attempts == 1


async def test_send_health_alerts_never_leaks_telegram_token() -> None:
    """При ошибке Telegram API токен бота никогда не попадает в возвращаемую ошибку."""
    secret_token = "999999:AAFakeSecretTelegramToken12345"
    settings = _make_settings(
        alert_telegram_bot_token=SecretStr(secret_token),
        alert_telegram_chat_id="-100123456",
        alert_webhook_url="https://user:superpass@hooks.example.com/alert?token=wbsecret",
    )

    original_async_client = httpx.AsyncClient

    def handler(request: httpx.Request) -> httpx.Response:
        if "telegram.org" in str(request.url):
            raise httpx.ConnectError(f"Failed connecting to https://api.telegram.org/bot{secret_token}/sendMessage")
        return httpx.Response(500, text="Webhook failed")

    class PatchedAsyncClient(original_async_client):  # type: ignore[valid-type, misc]
        def __init__(self, *args: object, **kwargs: object) -> None:
            kwargs["transport"] = httpx.MockTransport(handler)
            super().__init__(*args, **kwargs)  # type: ignore[arg-type]

    monkeypatch = pytest.MonkeyPatch()
    monkeypatch.setattr("app.monitor.httpx.AsyncClient", PatchedAsyncClient)
    try:
        delivered, errors = await send_health_alerts(
            [HealthNotifyCampaignPreview(campaign_id=1, campaign_name="Test", status="error", issues=["Empty"])],
            total_checked=1,
            settings=settings,
        )
    finally:
        monkeypatch.undo()

    assert delivered == []
    assert len(errors) == 2
    joined = " | ".join(errors)
    assert secret_token not in joined
    assert "superpass" not in joined
    assert "wbsecret" not in joined


def test_sanitize_csv_cell_and_escape_like() -> None:
    """Проверяет нейтрализацию CSV-формул и экранирование wildcard-символов LIKE."""
    assert sanitize_csv_cell("=SUM(A1:A2)") == "'=SUM(A1:A2)"
    assert sanitize_csv_cell("+cmd|' /C calc'!A0") == "'+cmd|' /C calc'!A0"
    assert sanitize_csv_cell("-10+20") == "'-10+20"
    assert sanitize_csv_cell("@SUM(1,2)") == "'@SUM(1,2)"
    assert sanitize_csv_cell("\t123") == "'\t123"
    assert sanitize_csv_cell("\r123") == "'\r123"
    assert sanitize_csv_cell(-42) == "-42"
    assert sanitize_csv_cell("normal text") == "normal text"
    assert sanitize_csv_cell(None) == ""

    assert escape_like(r"100%_test\path") == r"100\%\_test\\path"


def test_redistribute_shares_and_stream_replacement_edge_cases() -> None:
    """Проверяет перераспределение нулевых долей, слияние с target и запрет удаления последнего оффера."""
    zero_offers = [
        {"offer_id": 1, "share": 0, "state": "active"},
        {"offer_id": 2, "share": 0, "state": "active"},
        {"offer_id": 3, "share": 0, "state": "active"},
    ]
    redistributed = redistribute_shares_to_100(zero_offers)
    assert [o["share"] for o in redistributed] == [34, 33, 33]
    assert sum(o["share"] for o in redistributed) == 100

    catalog = {
        1: {"id": 1, "name": "Offer 1"},
        2: {"id": 2, "name": "Offer 2"},
    }
    # Слияние оффера 1 в уже существующий в потоке оффер 2
    _before, after, skip = compute_stream_replacement(
        [{"offer_id": 1, "share": 40, "state": "active"}, {"offer_id": 2, "share": 60, "state": "active"}],
        source_offer_id=1,
        target_offer_id=2,
        offer_catalog=catalog,
    )
    assert skip is None
    assert after == [{"offer_id": 2, "name": "Offer 2", "share": 100, "state": "active"}]

    # Отключение единственного активного оффера должно возвращать причину пропуска
    _b, _a, skip_last = compute_stream_replacement(
        [{"offer_id": 1, "share": 100, "state": "active"}],
        source_offer_id=1,
        target_offer_id=None,
        offer_catalog=catalog,
    )
    assert skip_last is not None


def test_auth_sanitizes_actor_rejects_bad_base64_and_protects_docs() -> None:
    """Проверяет очистку X-Actor, строгий base64 и защиту /docs при Basic Auth."""
    settings = _make_settings(auth_username="admin", auth_password=SecretStr("pass123"))
    assert verify_basic_auth_header("Basic not!valid!base64", settings) is None

    scope_docs = {
        "type": "http",
        "method": "GET",
        "path": "/docs",
        "headers": [(b"x-actor", b"alice\r\nforged\x00user")],
    }
    req_docs = Request(scope_docs)
    ok, _actor = resolve_actor(req_docs, settings)
    assert ok is False

    scope_open = {
        "type": "http",
        "method": "GET",
        "path": "/health",
        "headers": [(b"x-actor", b"alice\r\nforged\x00user")],
    }
    req_open = Request(scope_open)
    ok_open, clean_actor = resolve_actor(req_open, _make_settings())
    assert ok_open is True
    assert "\r" not in clean_actor
    assert "\n" not in clean_actor
    assert "\x00" not in clean_actor
    assert clean_actor == "alice forged user"


async def test_keitaro_ops_parsers_gather_pagination_and_normalizers() -> None:
    """Проверяет утилиты keitaro_ops: парсеры, gather_bounded, пагинацию и нормализацию потоков."""
    assert safe_int(None, 5) == 5
    assert safe_int(True, 5) == 5
    assert safe_int(42) == 42
    assert safe_int("   ", 7) == 7
    assert safe_int("abc", 9) == 9
    assert parse_optional_int(" 15 ") == 15
    assert parse_optional_float(None) is None
    assert parse_optional_float(False) is None
    assert parse_optional_float(" ") is None
    assert parse_optional_float("3.5") == 3.5
    assert parse_optional_float("bad") is None

    assert await gather_bounded([]) == []

    async def _double(x: int) -> int:
        return x * 2

    assert await gather_bounded([_double(1), _double(2), _double(3)], limit=2) == [2, 4, 6]

    class PagedClient:
        def __init__(self) -> None:
            self.offsets: list[int | None] = []

        async def list_campaigns(self, limit: int | None = None, offset: int | None = None) -> list[dict[str, object]]:
            self.offsets.append(offset)
            if offset == 0:
                return [
                    {"id": 1, "state": "active"},
                    {"id": 1, "state": "active"},
                    {"id": "bad"},
                    {"id": 2, "state": "deleted"},
                ]
            if offset == 4:
                return [{"id": 3, "state": "active"}]
            return []

    rows = await fetch_all_campaigns(PagedClient(), page_size=4, max_campaigns=10)  # type: ignore[arg-type]
    assert [r["id"] for r in rows] == [1, 3]

    class SinglePageClient:
        async def list_campaigns(self, limit: int | None = None, offset: int | None = None) -> list[dict[str, object]]:
            return [{"id": 10, "state": "active"}, {"id": 11, "state": "active"}]

    limited = await fetch_all_campaigns(SinglePageClient(), page_size=2, max_campaigns=1)  # type: ignore[arg-type]
    assert [r["id"] for r in limited] == [10]

    assert apply_campaign_name_prefix("  Offer  ", "") == "Offer"
    assert apply_campaign_name_prefix("pre_Offer", "pre_") == "pre_Offer"
    assert apply_campaign_name_prefix("Offer", "pre_") == "pre_Offer"

    summary = to_campaign_summary({"id": 7, "name": "Cmp"}, "https://kt.example")
    assert summary.id == 7
    assert summary.keitaro_url == "https://kt.example/admin/#!/campaigns/7"

    stream_raw = {
        "id": 55,
        "filters": ["junk", {"name": "country", "mode": "reject", "payload": ["de", ""]}],
        "offers": ["junk", {"offer_id": None}, {"offer_id": 18001, "share": 100}],
    }
    catalog = {18001: {"id": 18001, "name": "Alpha", "country": ["DE"]}}
    info = build_stream_info(stream_raw, 7, catalog)
    assert len(info.filters) == 1
    assert len(info.offers) == 1 and info.offers[0].name == "Alpha"

    assert extract_country_codes({"filters": "bad"}) == []
    assert extract_country_codes(stream_raw) == ["DE"]
    assert extract_country_codes({"filters": [{"name": "device", "payload": ["mobile"]}]}) == []

    assert normalize_stream_offers({"offers": "bad"}, catalog) == []
    assert normalize_stream_offers(stream_raw, catalog) == [
        {"offer_id": 18001, "name": "Alpha", "share": 100, "state": "active"}
    ]

    updated_filters = build_updated_country_filters(stream_raw, ["FR"])
    assert updated_filters == [{"name": "country", "mode": "reject", "payload": ["FR"]}]
    assert build_updated_country_filters(stream_raw, []) == []

"""Unit-тесты сервиса Drift Check / выравнивания и слоя БД."""

from typing import Any, cast

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app import database
from app.exceptions import BadRequestError, NotFoundError
from app.keitaro import KeitaroClientProtocol, KeitaroError
from app.models import OperationLog
from app.schemas import CampaignDiffRequest
from app.services.diff import align_campaigns_service, diff_campaigns_service

OFFERS = [{"id": 1, "name": "Offer A"}, {"id": 2, "name": "Offer B"}]


def _landing(sid: int, pos: int, offers: list[tuple[int, int]]) -> dict[str, Any]:
    return {
        "id": sid,
        "name": f"Flow {sid}",
        "position": pos,
        "schema": "landings",
        "offers": [{"offer_id": oid, "share": share, "state": "active"} for oid, share in offers],
    }


def _redirect(sid: int, pos: int, url: str) -> dict[str, Any]:
    return {"id": sid, "name": f"Geo {sid}", "position": pos, "schema": "redirect", "action_payload": url}


class FakeClient:
    """Минимальный клиент Keitaro на словарях с возможностью инъекции ошибок."""

    def __init__(
        self,
        campaigns: dict[int, Any],
        streams: dict[int, list[dict[str, Any]]],
        *,
        fail_get: set[int] | None = None,
        fail_update: set[int] | None = None,
        fail_offers: bool = False,
    ) -> None:
        self.campaigns, self.streams = campaigns, streams
        self.fail_get, self.fail_update = fail_get or set(), fail_update or set()
        self.fail_offers = fail_offers
        self.updates: list[tuple[int, dict[str, Any]]] = []

    async def get_campaign(self, cid: int) -> Any:
        if cid in self.fail_get:
            raise KeitaroError(f"campaign {cid} down", status_code=504)
        return self.campaigns.get(cid)

    async def list_campaign_streams(self, cid: int) -> Any:
        if cid in self.fail_get:
            raise KeitaroError(f"streams {cid} down", status_code=504)
        return self.streams.get(cid, [])

    async def list_offers(self) -> Any:
        if self.fail_offers:
            raise KeitaroError("offers down", status_code=502)
        return OFFERS

    async def update_stream(self, sid: int, payload: dict[str, Any]) -> Any:
        if sid in self.fail_update:
            raise KeitaroError(f"update {sid} failed")
        self.updates.append((sid, payload))
        return {"id": sid, **payload}


REF = 10


def _ref_streams() -> list[dict[str, Any]]:
    # Порядок в ответе намеренно перепутан: сервис обязан сортировать по position
    return [_landing(102, 2, [(1, 60), (2, 40)]), _redirect(101, 1, "https://safe.example")]


# --- diff_campaigns_service ---


async def test_diff_detects_every_drift_kind() -> None:
    client = FakeClient(
        campaigns={REF: {"id": REF, "name": "Ref"}, 20: {"id": 20, "name": "Same"}, 30: {"id": 30}, 40: None},
        streams={
            REF: _ref_streams(),
            20: [_redirect(201, 1, "https://safe.example"), _landing(202, 2, [(2, 40), (1, 60)])],
            30: [_redirect(301, 1, "https://other.example"), _landing(302, 2, [(1, 100)]), _redirect(303, 3, "x")],
            40: [_landing(401, 1, [(1, 100)])],
        },
    )
    resp = await diff_campaigns_service(
        CampaignDiffRequest(reference_campaign_id=REF, target_campaign_ids=[20, 30, 40]),
        cast(KeitaroClientProtocol, client),
    )
    by_id = {t.campaign_id: t for t in resp.targets}
    assert resp.reference_campaign_name == "Ref"

    assert by_id[20].in_sync is True
    assert [d.status for d in by_id[20].differences] == ["in_sync", "in_sync"]

    statuses_30 = [d.status for d in by_id[30].differences]
    assert by_id[30].in_sync is False
    assert by_id[30].campaign_name == "Campaign #30"
    assert statuses_30 == ["drift", "drift", "extra_in_target"]
    assert "URL редиректа" in by_id[30].differences[0].details
    assert by_id[30].differences[1].offer_diff

    statuses_40 = [d.status for d in by_id[40].differences]
    assert by_id[40].campaign_name == "#40"
    assert statuses_40 == ["drift", "missing_in_target"]
    assert "схемы" in by_id[40].differences[0].details


async def test_diff_reference_not_found_and_upstream_errors() -> None:
    req = CampaignDiffRequest(reference_campaign_id=REF, target_campaign_ids=[20])
    with pytest.raises(NotFoundError) as nf:
        await diff_campaigns_service(req, cast(KeitaroClientProtocol, FakeClient({}, {})))
    assert nf.value.status_code == 404

    with pytest.raises(KeitaroError) as up:
        await diff_campaigns_service(
            req, cast(KeitaroClientProtocol, FakeClient({REF: {"id": REF}}, {}, fail_offers=True))
        )
    assert up.value.status_code == 502

    with pytest.raises(KeitaroError) as tgt:
        await diff_campaigns_service(
            req, cast(KeitaroClientProtocol, FakeClient({REF: {"id": REF}}, {}, fail_get={20}))
        )
    assert tgt.value.status_code == 504


# --- align_campaigns_service ---


async def test_align_updates_landings_and_reports_partial_failures(db_session: AsyncSession) -> None:
    client = FakeClient(
        campaigns={20: {"id": 20, "name": "T20"}, 30: {"id": 30, "name": "T30"}},
        streams={
            REF: _ref_streams() + [_landing(103, 3, [])],
            20: [_redirect(201, 1, "u"), _landing(202, 2, [(1, 100)]), _landing(203, 3, [(2, 100)])],
            30: [_landing(301, 1, [(1, 100)])],
        },
        fail_get={40},
        fail_update={301},
    )
    resp = await align_campaigns_service(
        CampaignDiffRequest(reference_campaign_id=REF, target_campaign_ids=[20, 30, 40]),
        db_session,
        cast(KeitaroClientProtocol, client),
    )
    by_id = {r.campaign_id: r for r in resp.results}
    assert (resp.total, resp.succeeded, resp.failed) == (3, 1, 2)

    # 202 выравнивается по первому эталонному landings-потоку, 203 — по второму (без офферов) пропускается
    assert by_id[20].status == "success"
    assert by_id[20].updated_streams == 1
    assert client.updates == [
        (
            202,
            {
                "offers": [
                    {"offer_id": 1, "share": 60, "state": "active"},
                    {"offer_id": 2, "share": 40, "state": "active"},
                ]
            },
        )
    ]
    assert by_id[30].status == "error" and by_id[30].campaign_name == "T30"
    assert by_id[40].status == "error" and by_id[40].error == "campaign 40 down"

    log = (await db_session.scalars(select(OperationLog))).one()
    assert log.operation == "bulk.campaign.align"
    assert log.status == "error"
    assert log.details is not None and log.details["failed"] == 2


async def test_align_requires_landings_in_reference(db_session: AsyncSession) -> None:
    req = CampaignDiffRequest(reference_campaign_id=REF, target_campaign_ids=[20])
    with pytest.raises(BadRequestError) as exc:
        await align_campaigns_service(
            req, db_session, cast(KeitaroClientProtocol, FakeClient({}, {REF: [_redirect(1, 1, "u")]}))
        )
    assert exc.value.status_code == 400

    with pytest.raises(KeitaroError) as up:
        await align_campaigns_service(
            req, db_session, cast(KeitaroClientProtocol, FakeClient({}, {}, fail_offers=True))
        )
    assert up.value.status_code == 502


# --- database ---


async def test_build_engine_picks_pool_by_dialect() -> None:
    sqlite_engine = database.build_engine("sqlite:///:memory:")
    assert sqlite_engine.dialect.name == "sqlite"
    pg_engine = database.build_engine("postgresql+psycopg://u:p@localhost:5432/db")
    assert pg_engine.dialect.name == "postgresql"
    assert pg_engine.pool.size() == 10  # type: ignore[attr-defined]
    await sqlite_engine.dispose()
    await pg_engine.dispose()


async def test_check_db_connection_with_and_without_session(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert await database.check_db_connection(db_session) is True

    class Broken:
        async def __aenter__(self) -> Broken:
            return self

        async def __aexit__(self, *_a: object) -> None:
            return None

        def execute(self, *_a: object) -> None:
            raise RuntimeError("db down")

    monkeypatch.setattr(database, "SessionLocal", Broken)
    assert await database.check_db_connection() is False


async def test_get_db_yields_session(monkeypatch: pytest.MonkeyPatch, db_session: AsyncSession) -> None:
    class Ctx:
        async def __aenter__(self) -> AsyncSession:
            return db_session

        async def __aexit__(self, *_a: object) -> None:
            return None

    monkeypatch.setattr(database, "SessionLocal", Ctx)
    generator = database.get_db()
    assert await anext(generator) is db_session
    await generator.aclose()


async def test_log_operation_rolls_back_on_failure(db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch) -> None:
    async def boom() -> None:
        raise RuntimeError("commit failed")

    monkeypatch.setattr(db_session, "commit", boom)
    await database.log_operation(db_session, operation="x", resource_type="campaign", resource_id=1, summary="s")
    monkeypatch.undo()
    assert (await db_session.scalars(select(OperationLog))).all() == []

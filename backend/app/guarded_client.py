"""Общий контроль версий для всех путей изменения кампаний в трекере."""

import asyncio
from collections.abc import AsyncGenerator
from typing import Any

from fastapi import Depends, Header, Request
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.concurrency import VersionRequiredError, campaign_locks, configuration_version, read_version
from app.database import get_db
from app.demo_keitaro import DemoKeitaroClient
from app.deps import get_keitaro_client
from app.exceptions import BadRequestError, ConflictError, NotFoundError
from app.keitaro import KeitaroClientProtocol
from app.keitaro_helpers import extract_rows
from app.profiles import get_active_profile_id
from app.services.keitaro_ops import gather_bounded


class ObservedClient:
    """Запоминает прочитанный снимок для версии предпросмотра; не кэширует HTTP-запросы."""

    def __init__(self, client: KeitaroClientProtocol) -> None:
        self.client = client
        self.base_url = getattr(client, "base_url", "")
        self.campaigns: dict[int, dict[str, Any]] = {}
        self.streams: dict[int, list[dict[str, Any]]] = {}
        self.expected: dict[int, str] | None = None
        self.locked: set[int] = set()
        self.checked: set[int] = set()
        self.created: set[int] = set()
        self.stream_campaigns: dict[int, int] = {}
        self.validation_locks: dict[int, asyncio.Lock] = {}

    async def get_campaign(self, campaign_id: int) -> Any:
        row = await self.client.get_campaign(campaign_id)
        if isinstance(row, dict) and row.get("id") is not None:
            self.campaigns[campaign_id] = row.copy()
        return row

    async def list_campaigns(self, limit: int | None = None, offset: int | None = None) -> Any:
        # Список может содержать только summary: версию считаем по полной карточке.
        return await self.client.list_campaigns(limit=limit, offset=offset)

    async def list_campaign_streams(self, campaign_id: int) -> Any:
        result = await self.client.list_campaign_streams(campaign_id)
        self.streams[campaign_id] = extract_rows(result)
        for row in self.streams[campaign_id]:
            if row.get("id") is not None:
                self.stream_campaigns[int(row["id"])] = campaign_id
        return result

    async def version(self, campaign_id: int) -> str:
        if campaign_id not in self.campaigns:
            await self.get_campaign(campaign_id)
        if campaign_id not in self.streams:
            await self.list_campaign_streams(campaign_id)
        if campaign_id not in self.campaigns:
            raise NotFoundError(f"Кампания #{campaign_id} не найдена")
        return configuration_version(self.campaigns[campaign_id], self.streams[campaign_id])

    async def validate(self, campaign_id: int) -> None:
        async with self.validation_locks.setdefault(campaign_id, asyncio.Lock()):
            await self._validate(campaign_id)

    async def _validate(self, campaign_id: int) -> None:
        if self.expected is None or campaign_id in self.created or campaign_id in self.checked:
            return
        if campaign_id not in self.locked:
            if not self.expected:
                raise VersionRequiredError("Передайте версии кампаний из загрузки или предпросмотра.")
            raise ConflictError(
                "Состав кампаний изменился. Постройте предпросмотр заново.", code="campaign_scope_changed"
            )
        actual = await read_version(self.client, campaign_id)
        expected = self.expected.get(campaign_id)
        if not expected:
            raise VersionRequiredError("Передайте версию кампании из загрузки или предпросмотра.")
        if expected != actual:
            raise ConflictError(
                f"Кампания #{campaign_id} изменена другим оператором. "
                "Загрузите актуальное состояние перед повторным сохранением.",
                code="campaign_version_conflict",
                details={"campaign_id": campaign_id},
            )
        self.checked.add(campaign_id)

    def __getattr__(self, name: str) -> Any:
        original = getattr(self.client, name)
        campaign_writes = {"update_campaign", "delete_campaign", "enable_campaign", "disable_campaign"}
        stream_writes = {"update_stream", "delete_stream", "enable_stream", "disable_stream"}
        if name not in campaign_writes | stream_writes | {"create_stream", "create_campaign"}:
            return original

        async def write(*args: Any, **kwargs: Any) -> Any:
            if name == "create_campaign":
                result = await original(*args, **kwargs)
                if isinstance(result, dict) and result.get("id") is not None:
                    self.created.add(int(result["id"]))
                return result
            if name == "create_stream":
                campaign_id = int(args[0]["campaign_id"])
            elif name in campaign_writes:
                campaign_id = int(args[0])
            else:
                stream_id = int(args[0])
                if stream_id in self.stream_campaigns:
                    campaign_id = self.stream_campaigns[stream_id]
                else:
                    stream = await self.client.get_stream(stream_id)
                    if not isinstance(stream, dict) or not stream.get("campaign_id"):
                        raise NotFoundError("Поток не найден")
                    campaign_id = int(stream["campaign_id"])
                    self.stream_campaigns[stream_id] = campaign_id
            await self.validate(campaign_id)
            result = await original(*args, **kwargs)
            self.campaigns.pop(campaign_id, None)
            self.streams.pop(campaign_id, None)
            return result

        return write


async def snapshot_versions(client: KeitaroClientProtocol, campaign_ids: list[int]) -> dict[int, str]:
    """Использует именно данные расчёта, чтобы версия и предпросмотр относились к одному снимку."""
    observed = client if isinstance(client, ObservedClient) else ObservedClient(client)
    return {cid: await observed.version(cid) for cid in sorted(set(campaign_ids))}


async def get_guarded_client(
    request: Request,
    client: KeitaroClientProtocol = Depends(get_keitaro_client),
    db: AsyncSession = Depends(get_db),
    if_match: str | None = Header(
        default=None,
        alias="If-Match",
        description="revision из загруженной кампании; обязательна при записи существующей кампании",
    ),
) -> AsyncGenerator[ObservedClient]:
    observed = ObservedClient(client)
    path = request.url.path
    read_only = request.method == "GET" or path.endswith(("/preview", "/diff", "/health/notify"))
    if read_only:
        yield observed
        return
    payload = await request.json() if await request.body() else {}
    if not isinstance(payload, dict):
        payload = {}
    raw_expected = payload.get("expected_versions", {})
    try:
        expected = {int(k): str(v) for k, v in raw_expected.items()}
    except (TypeError, ValueError, AttributeError) as exc:
        raise BadRequestError("Некорректный expected_versions") from exc
    parts = path.rstrip("/").split("/")
    ids: list[int] = []
    if "campaigns" in parts:
        tail = parts[parts.index("campaigns") + 1 :]
        if tail and tail[0].isdigit():
            ids = [int(tail[0])]
        elif tail and tail[0] != "bulk":
            selected = payload.get("campaign_ids") or payload.get("target_campaign_ids")
            ids = [int(cid) for cid in selected] if isinstance(selected, list) else list(expected)
            if payload.get("reference_campaign_id"):
                ids.append(int(payload["reference_campaign_id"]))
    elif "streams" in parts:
        tail = parts[parts.index("streams") + 1 :]
        if tail and tail[0].isdigit():
            stream = await client.get_stream(int(tail[0]))
            if isinstance(stream, dict) and stream.get("campaign_id"):
                ids = [int(stream["campaign_id"])]
        elif payload.get("campaign_id"):
            ids = [int(payload["campaign_id"])]
    if len(ids) == 1 and if_match:
        expected[ids[0]] = if_match.strip('"')
    observed.expected = expected
    observed.locked = set(ids)
    bind = db.bind
    assert bind is not None
    # Алиасы профилей одного реального трекера разделяют одну блокировку.
    scope = (
        f"demo:{get_active_profile_id()}"
        if isinstance(client, DemoKeitaroClient)
        else str(getattr(client, "base_url", "")).rstrip("/") or get_active_profile_id()
    )
    async with campaign_locks(bind.url if isinstance(bind, AsyncEngine) else bind.engine.url, ids, scope=scope):
        # Проверяем все версии до первой записи: конфликт не создаёт частичного результата пакета.
        for cid in expected:
            if cid not in observed.locked:
                raise BadRequestError("Версия передана для кампании вне области операции")
        await gather_bounded([observed.validate(cid) for cid in expected], limit=8)
        yield observed


async def validate_write_targets(client: KeitaroClientProtocol, ids: list[int]) -> None:
    """Отклоняет весь план, если он вышел за сохранённый предпросмотр."""
    if isinstance(client, ObservedClient):
        await gather_bounded([client.validate(cid) for cid in sorted(set(ids))], limit=8)

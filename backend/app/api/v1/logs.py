"""Роутер просмотра, фильтрации и экспорта журнала операций из PostgreSQL."""

import csv
import io
import json
from typing import Any, Literal

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy import Select, String, cast, desc, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models import OperationLog
from app.profiles import get_active_profile_id
from app.schemas import OperationLogItem
from app.services.keitaro_ops import escape_like, sanitize_csv_cell

router = APIRouter(prefix="/logs", tags=["logs"])


def _apply_log_filters(
    stmt: Select[Any],
    *,
    operation: str | None,
    resource_id: str | None,
    status: str | None,
    actor: str | None,
    search: str | None,
) -> Select[Any]:
    stmt = stmt.where(OperationLog.profile_id == get_active_profile_id())
    if operation:
        stmt = stmt.where(OperationLog.operation == operation)
    if resource_id is not None and (rid := resource_id.strip()) and rid.isdigit():
        # Частичное совпадение по цифрам ID (например «94» → #940).
        escaped_rid = escape_like(rid)
        stmt = stmt.where(cast(OperationLog.resource_id, String).like(f"%{escaped_rid}%", escape="\\"))
    if status:
        stmt = stmt.where(OperationLog.status == status)
    if actor and actor.strip():
        escaped_actor = escape_like(actor.strip())
        stmt = stmt.where(OperationLog.actor.ilike(f"%{escaped_actor}%", escape="\\"))
    if search and search.strip():
        q = f"%{escape_like(search.strip())}%"
        stmt = stmt.where(
            or_(
                OperationLog.summary.ilike(q, escape="\\"),
                OperationLog.operation.ilike(q, escape="\\"),
                OperationLog.actor.ilike(q, escape="\\"),
            )
        )
    return stmt


def _to_item(row: OperationLog) -> OperationLogItem:
    return OperationLogItem(
        id=row.id,
        operation=row.operation,
        resource_type=row.resource_type,
        resource_id=row.resource_id,
        summary=row.summary,
        status=row.status,
        actor=row.actor,
        details=row.details,
        created_at=row.created_at,
    )


@router.get("/actors", response_model=list[str])
async def list_operation_log_actors(
    db: AsyncSession = Depends(get_db),
) -> list[str]:
    """Возвращает уникальные имена операторов из журнала текущего профиля (для выбора в UI)."""
    stmt = (
        select(OperationLog.actor, func.max(OperationLog.id).label("last_id"))
        .where(
            OperationLog.profile_id == get_active_profile_id(),
            OperationLog.actor.is_not(None),
            OperationLog.actor != "",
        )
        .group_by(OperationLog.actor)
        .order_by(desc("last_id"))
    )
    rows = (await db.execute(stmt)).all()
    actors: list[str] = []
    for actor, _last_id in rows:
        name = (actor or "").strip()
        if not name or name.lower() == "anonymous":
            continue
        actors.append(name)
    return actors


@router.get("/operations", response_model=list[str])
async def list_operation_log_types(
    db: AsyncSession = Depends(get_db),
) -> list[str]:
    """Возвращает уникальные типы операций из журнала текущего профиля (для фильтра в UI)."""
    stmt = (
        select(OperationLog.operation, func.max(OperationLog.id).label("last_id"))
        .where(
            OperationLog.profile_id == get_active_profile_id(),
            OperationLog.operation.is_not(None),
            OperationLog.operation != "",
        )
        .group_by(OperationLog.operation)
        .order_by(desc("last_id"))
    )
    rows = (await db.execute(stmt)).all()
    operations: list[str] = []
    for operation, _last_id in rows:
        name = (operation or "").strip()
        if name:
            operations.append(name)
    return operations


@router.get("", response_model=list[OperationLogItem])
async def list_operation_logs(
    response: Response,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    operation: str | None = Query(default=None, description="Фильтр по типу операции"),
    resource_id: str | None = Query(
        default=None,
        description="Фильтр по ID ресурса (частичное совпадение по цифрам)",
    ),
    status: str | None = Query(default=None, description="Фильтр по статусу (success/error)"),
    actor: str | None = Query(default=None, description="Фильтр по оператору"),
    search: str | None = Query(default=None, description="Поиск по описанию или операции"),
    db: AsyncSession = Depends(get_db),
) -> list[OperationLogItem]:
    """Возвращает записи журнала операций с фильтрами, пагинацией и X-Total-Count."""
    count_stmt = _apply_log_filters(
        select(func.count(OperationLog.id)),
        operation=operation,
        resource_id=resource_id,
        status=status,
        actor=actor,
        search=search,
    )
    total = (await db.scalar(count_stmt)) or 0
    response.headers["X-Total-Count"] = str(total)

    data_stmt = _apply_log_filters(
        select(OperationLog),
        operation=operation,
        resource_id=resource_id,
        status=status,
        actor=actor,
        search=search,
    )
    rows = (await db.scalars(data_stmt.order_by(desc(OperationLog.id)).offset(offset).limit(limit))).all()
    return [_to_item(row) for row in rows]


@router.get("/export")
async def export_operation_logs(
    format: Literal["csv", "json"] = Query(default="csv", description="Формат экспорта: csv или json"),  # noqa: A002
    limit: int = Query(default=1000, ge=1, le=5000),
    operation: str | None = Query(default=None),
    resource_id: str | None = Query(default=None),
    status: str | None = Query(default=None),
    actor: str | None = Query(default=None),
    search: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """Экспортирует отфильтрованный журнал операций в формате CSV или JSON."""
    stmt = _apply_log_filters(
        select(OperationLog),
        operation=operation,
        resource_id=resource_id,
        status=status,
        actor=actor,
        search=search,
    )
    rows = (await db.scalars(stmt.order_by(desc(OperationLog.id)).limit(limit))).all()
    items = [_to_item(row) for row in rows]

    if format == "json":
        payload = json.dumps([item.model_dump(mode="json") for item in items], ensure_ascii=False, indent=2)
        return Response(
            content=payload,
            media_type="application/json; charset=utf-8",
            headers={"Content-Disposition": 'attachment; filename="operation-logs.json"'},
        )

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["id", "created_at", "operation", "resource_type", "resource_id", "status", "actor", "summary"])
    for item in items:
        writer.writerow(
            [
                item.id,
                item.created_at.isoformat(),
                sanitize_csv_cell(item.operation),
                sanitize_csv_cell(item.resource_type),
                item.resource_id if item.resource_id is not None else "",
                sanitize_csv_cell(item.status),
                sanitize_csv_cell(item.actor or ""),
                sanitize_csv_cell(item.summary),
            ]
        )
    return Response(
        content=buf.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="operation-logs.csv"'},
    )

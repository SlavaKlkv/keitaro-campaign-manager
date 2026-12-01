"""Роутер управления шаблонами кампаний и пресетами сплитов (PostgreSQL)."""

from typing import Literal

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db, log_operation
from app.exceptions import NotFoundError
from app.models import CampaignTemplate
from app.profiles import get_active_profile_id
from app.schemas import CampaignTemplateCreateRequest, CampaignTemplateItem

router = APIRouter(prefix="/templates", tags=["templates"])


def _to_item(row: CampaignTemplate) -> CampaignTemplateItem:
    kind: Literal["campaign", "split"] = "split" if row.kind == "split" else "campaign"
    return CampaignTemplateItem(
        id=row.id,
        name=row.name,
        kind=kind,
        payload=row.payload,
        created_at=row.created_at,
    )


@router.get("", response_model=list[CampaignTemplateItem])
async def list_templates(
    kind: Literal["campaign", "split"] | None = Query(default=None, description="Фильтр по типу шаблона"),
    db: AsyncSession = Depends(get_db),
) -> list[CampaignTemplateItem]:
    """Возвращает список сохранённых шаблонов кампаний и пресетов сплитов."""
    stmt = select(CampaignTemplate).where(CampaignTemplate.profile_id == get_active_profile_id())
    if kind is not None:
        stmt = stmt.where(CampaignTemplate.kind == kind)
    rows = (await db.scalars(stmt.order_by(desc(CampaignTemplate.id)))).all()
    return [_to_item(row) for row in rows]


@router.post("", response_model=CampaignTemplateItem, status_code=status.HTTP_201_CREATED)
async def create_template(
    payload: CampaignTemplateCreateRequest,
    db: AsyncSession = Depends(get_db),
) -> CampaignTemplateItem:
    """Сохраняет новый шаблон кампании или пресет сплита в PostgreSQL."""
    entry = CampaignTemplate(
        profile_id=get_active_profile_id(),
        name=payload.name,
        kind=payload.kind,
        payload=payload.payload,
    )
    db.add(entry)
    await db.commit()
    await db.refresh(entry)
    await log_operation(
        db,
        operation="template.create",
        resource_type="template",
        resource_id=entry.id,
        summary=f"Сохранён шаблон ({entry.kind}) '{entry.name}'",
        status="success",
        details={"template_id": entry.id, "kind": entry.kind, "name": entry.name},
    )
    return _to_item(entry)


@router.delete("/{id}", status_code=status.HTTP_200_OK)
async def delete_template(
    id: int,  # noqa: A002
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Удаляет шаблон по ID."""
    entry = await db.get(CampaignTemplate, id)
    if entry is None or entry.profile_id != get_active_profile_id():
        raise NotFoundError(f"Шаблон #{id} не найден")
    name = entry.name
    kind = entry.kind
    await db.delete(entry)
    await db.commit()
    await log_operation(
        db,
        operation="template.delete",
        resource_type="template",
        resource_id=id,
        summary=f"Удалён шаблон ({kind}) '{name}'",
        status="success",
        details={"template_id": id, "kind": kind, "name": name},
    )
    return {"deleted": True, "id": id}

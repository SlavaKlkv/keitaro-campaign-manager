"""Роутер управления шаблонами кампаний и пресетами сплитов (PostgreSQL)."""

from typing import Literal

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from app.database import get_db, log_operation
from app.exceptions import NotFoundError
from app.models import CampaignTemplate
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
def list_templates(
    kind: Literal["campaign", "split"] | None = Query(default=None, description="Фильтр по типу шаблона"),
    db: Session = Depends(get_db),
) -> list[CampaignTemplateItem]:
    """Возвращает список сохранённых шаблонов кампаний и пресетов сплитов."""
    stmt = select(CampaignTemplate)
    if kind is not None:
        stmt = stmt.where(CampaignTemplate.kind == kind)
    rows = db.scalars(stmt.order_by(desc(CampaignTemplate.id))).all()
    return [_to_item(row) for row in rows]


@router.post("", response_model=CampaignTemplateItem, status_code=status.HTTP_201_CREATED)
def create_template(
    payload: CampaignTemplateCreateRequest,
    db: Session = Depends(get_db),
) -> CampaignTemplateItem:
    """Сохраняет новый шаблон кампании или пресет сплита в PostgreSQL."""
    entry = CampaignTemplate(
        name=payload.name,
        kind=payload.kind,
        payload=payload.payload,
    )
    db.add(entry)
    db.commit()
    db.refresh(entry)
    log_operation(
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
def delete_template(
    id: int,  # noqa: A002
    db: Session = Depends(get_db),
) -> dict[str, object]:
    """Удаляет шаблон по ID."""
    entry = db.get(CampaignTemplate, id)
    if entry is None:
        raise NotFoundError(f"Шаблон #{id} не найден")
    name = entry.name
    kind = entry.kind
    db.delete(entry)
    db.commit()
    log_operation(
        db,
        operation="template.delete",
        resource_type="template",
        resource_id=id,
        summary=f"Удалён шаблон ({kind}) '{name}'",
        status="success",
        details={"template_id": id, "kind": kind, "name": name},
    )
    return {"deleted": True, "id": id}

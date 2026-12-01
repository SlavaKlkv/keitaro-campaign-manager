"""Асинхронные сессии PostgreSQL и запись журнала операций."""

from collections.abc import AsyncGenerator
import logging
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase

from app.config import get_settings

logger = logging.getLogger(__name__)


class Base(DeclarativeBase):
    """Базовый класс декларативных моделей SQLAlchemy."""


def build_engine(database_url: str | None = None) -> AsyncEngine:
    """Выбирает async-драйвер; psycopg 3 поддерживает оба режима с тем же URL."""
    url = database_url or get_settings().database_url
    if url.startswith("sqlite"):
        url = url.replace("sqlite://", "sqlite+aiosqlite://", 1)
        return create_async_engine(url, pool_pre_ping=True)
    return create_async_engine(url, pool_pre_ping=True, pool_size=10, max_overflow=20, pool_recycle=1800)


engine = build_engine()
SessionLocal = async_sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


async def get_db() -> AsyncGenerator[AsyncSession]:
    """Выдаёт отдельную сессию на запрос, закрывая незавершённые транзакции при выходе."""
    async with SessionLocal() as session:
        yield session


async def check_db_connection(db: AsyncSession | None = None) -> bool:
    """Проверяет доступность БД без блокировки event loop."""
    try:
        if db is not None:
            await db.execute(text("SELECT 1"))
        else:
            async with SessionLocal() as session:
                await session.execute(text("SELECT 1"))
        return True
    except Exception as exc:
        logger.warning("Проверка подключения к БД завершилась ошибкой: %s", exc)
        return False


async def log_operation(
    db: AsyncSession,
    *,
    operation: str,
    resource_type: str,
    resource_id: int | None,
    summary: str,
    status: str = "success",
    actor: str | None = None,
    details: dict[str, Any] | None = None,
) -> None:
    """Фиксирует событие; сбой локального журнала не отменяет уже выполненную запись Keitaro."""
    from app.auth import get_current_actor
    from app.models import OperationLog
    from app.profiles import get_active_profile_id

    try:
        db.add(
            OperationLog(
                profile_id=get_active_profile_id(),
                operation=operation,
                resource_type=resource_type,
                resource_id=resource_id,
                summary=summary,
                status=status,
                actor=actor if actor is not None else get_current_actor(),
                details=details,
            )
        )
        await db.commit()
    except Exception as exc:
        logger.warning("Не удалось записать событие %s в operation_logs: %s", operation, exc)
        await db.rollback()

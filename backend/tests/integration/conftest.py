"""Отдельная PostgreSQL-схема для каждого конкурентного интеграционного теста."""

from collections.abc import AsyncGenerator
import os
from uuid import uuid4

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.concurrency import close_lock_engines
from app.database import Base


@pytest.fixture()
async def postgres_sessions() -> AsyncGenerator[tuple[AsyncEngine, async_sessionmaker[AsyncSession]]]:
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL не задан: PostgreSQL-интеграция запускается отдельно и в CI")
    schema = "test_" + uuid4().hex
    admin = create_async_engine(url, poolclass=NullPool)
    async with admin.begin() as conn:
        await conn.execute(text(f'CREATE SCHEMA "{schema}"'))
    engine = create_async_engine(url, poolclass=NullPool, connect_args={"options": f"-csearch_path={schema}"})
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    try:
        yield engine, async_sessionmaker(engine, expire_on_commit=False)
    finally:
        await close_lock_engines()
        await engine.dispose()
        async with admin.begin() as conn:
            await conn.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        await admin.dispose()

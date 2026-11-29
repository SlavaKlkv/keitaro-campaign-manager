"""Изолированные async-сессии и API-клиент без обращений к живому трекеру."""

from collections.abc import AsyncGenerator, Generator
from pathlib import Path

from fastapi.testclient import TestClient
import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.cache import meta_cache
from app.database import Base, get_db
from app.demo_keitaro import reset_demo_keitaro_client
from app.main import app
from tests.versioned_client import VersionedTestClient


@pytest.fixture(autouse=True)
def reset_runtime_caches() -> Generator[None]:
    """Очищает in-memory состояние между тестами."""
    meta_cache.invalidate()
    reset_demo_keitaro_client()
    yield
    meta_cache.invalidate()


@pytest.fixture()
async def db_session(tmp_path: Path) -> AsyncGenerator[AsyncSession]:
    """aiosqlite-файл позволяет API-потоку и pytest использовать один тестовый набор данных."""
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'test.db'}", poolclass=NullPool)
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, autoflush=False, expire_on_commit=False)
    async with factory() as session:
        yield session
    await engine.dispose()


@pytest.fixture()
def api_client(db_session: AsyncSession) -> Generator[TestClient]:
    """TestClient с асинхронной зависимостью БД."""

    async def override_db() -> AsyncGenerator[AsyncSession]:
        yield db_session

    app.dependency_overrides[get_db] = override_db
    try:
        with VersionedTestClient(app) as client:
            yield client
    finally:
        app.dependency_overrides.clear()

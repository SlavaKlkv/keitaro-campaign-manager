"""Примитивы: парсинг значений, ограниченный gather и защита CSV/LIKE."""

import asyncio
from collections.abc import Coroutine, Sequence
from typing import Any

_CSV_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def safe_int(value: Any, default: int | None = None) -> int | None:
    """Безопасно преобразует значение к int или возвращает default."""
    if value is None or isinstance(value, bool):
        return default
    if isinstance(value, int):
        return value
    text = str(value).strip()
    if not text:
        return default
    try:
        return int(text)
    except ValueError:
        return default


def parse_optional_int(value: Any) -> int | None:
    """Безопасно преобразует значение в int или возвращает None."""
    return safe_int(value, None)


def parse_optional_float(value: Any) -> float | None:
    """Безопасно преобразует значение в float или возвращает None."""
    if value is None or isinstance(value, bool) or str(value).strip() == "":
        return None
    try:
        return float(value)
    except TypeError, ValueError:
        return None


async def gather_bounded[T](coros: Sequence[Coroutine[Any, Any, T]], limit: int = 8) -> list[T]:
    """Выполняет корутины параллельно с ограничением конкурентности, сохраняя исходный порядок."""
    if not coros:
        return []
    semaphore = asyncio.Semaphore(max(1, limit))

    async def _run(coro: Coroutine[Any, Any, T]) -> T:
        async with semaphore:
            return await coro

    tasks = [asyncio.create_task(_run(c)) for c in coros]
    try:
        return list(await asyncio.gather(*tasks))
    except BaseException:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        raise
    finally:
        for coro in coros:
            coro.close()


def sanitize_csv_cell(value: object) -> str:
    """Нейтрализует CSV Formula Injection для строковых ячеек, начинающихся с опасных символов."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return str(value)
    if isinstance(value, (int, float)):
        return str(value)
    text = str(value)
    if text and text[0] in _CSV_FORMULA_PREFIXES:
        return f"'{text}"
    return text


def escape_like(value: str) -> str:
    """Экранирует спецсимволы LIKE (\\, %, _) для безопасного поиска по подстроке."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")

# syntax=docker/dockerfile:1
# Multi-stage: deps → dev | test | prod
# Сборка: docker build --target <dev|test|prod> .

# ── Общая база ───────────────────────────────────────────────────────────────
FROM python:3.14-slim AS base

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_PROJECT_ENVIRONMENT=/opt/venv \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    PATH="/opt/venv/bin:$PATH" \
    PYTHONPATH="/app"

WORKDIR /app

COPY --from=ghcr.io/astral-sh/uv:0.8.4 /uv /usr/local/bin/uv

RUN groupadd --gid 10001 appuser \
    && useradd --uid 10001 --gid appuser --shell /usr/sbin/nologin --create-home appuser

# ── Зависимости (разделение prod / dev для кеша слоёв) ───────────────────────
FROM base AS deps-prod

COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

FROM base AS deps-dev

COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --extra dev --no-install-project

# ── DEV: hot-reload через Compose Watch + uvicorn --reload ───────────────────
FROM deps-dev AS dev

COPY --chown=appuser:appuser app ./app
COPY --chown=appuser:appuser alembic.ini .
COPY --chown=appuser:appuser alembic ./alembic
COPY --chown=appuser:appuser entrypoint.sh /app/entrypoint.sh
COPY --chown=appuser:appuser tests ./tests
COPY --chown=appuser:appuser mypy.ini pyrightconfig.json ./

RUN chmod 755 /app/entrypoint.sh \
    && mkdir -p /app/.cache \
    && chown -R appuser:appuser /app

USER appuser

EXPOSE 8000

ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--reload", "--reload-dir", "/app/app", "--proxy-headers", "--forwarded-allow-ips", "*"]

# ── TEST: pytest, ruff, mypy, pyright ────────────────────────────────────────
FROM deps-dev AS test

# Pyright (nodeenv) требует libatomic в slim-образе
USER root
RUN apt-get update \
    && apt-get install -y --no-install-recommends libatomic1 \
    && rm -rf /var/lib/apt/lists/*

COPY --chown=appuser:appuser app ./app
COPY --chown=appuser:appuser alembic.ini .
COPY --chown=appuser:appuser alembic ./alembic
COPY --chown=appuser:appuser entrypoint.sh /app/entrypoint.sh
COPY --chown=appuser:appuser tests ./tests
COPY --chown=appuser:appuser mypy.ini pyrightconfig.json ./
COPY --chown=appuser:appuser docker-checks.sh /app/docker-checks.sh

RUN chmod 755 /app/entrypoint.sh /app/docker-checks.sh \
    && chown -R appuser:appuser /app

USER appuser

# Без авто-миграций и без долгоживущего процесса — контейнер завершается после проверок
ENTRYPOINT []
CMD ["/app/docker-checks.sh"]

# ── PROD: минимальный runtime без dev-зависимостей ───────────────────────────
FROM base AS prod

COPY --from=deps-prod /opt/venv /opt/venv

COPY --chown=appuser:appuser app ./app
COPY --chown=appuser:appuser alembic.ini .
COPY --chown=appuser:appuser alembic ./alembic
COPY --chown=appuser:appuser entrypoint.sh /app/entrypoint.sh

RUN chmod 755 /app/entrypoint.sh \
    && chown -R appuser:appuser /app

USER appuser

EXPOSE 8000

HEALTHCHECK --interval=10s --timeout=5s --start-period=15s --retries=5 \
    CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health')"]

ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips", "*"]

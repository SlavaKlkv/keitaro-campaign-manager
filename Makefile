.PHONY: help \
	dev dev-down dev-logs dev-restart dev-rebuild dev-ps dev-clean \
	test test-backend test-frontend lint check \
	migrate-dev migration-dev migrate-prod \
	prod prod-build prod-down prod-restart prod-logs prod-ps prod-clean backup-db \
	env-init compose-config \
	up down rebuild ps logs migrate

# --- Общие настройки ---
POSTGRES_USER ?= postgres
POSTGRES_DB ?= keitaro_manager

COMPOSE_DEV  = docker compose -p kcm-dev  -f docker-compose.yml -f docker-compose.dev.yml  --env-file .env.dev
COMPOSE_TEST = docker compose -p kcm-test -f docker-compose.yml -f docker-compose.test.yml --env-file .env.test
COMPOSE_PROD = docker compose -p kcm-prod -f docker-compose.yml --env-file .env.prod

# Сообщение для make migration-dev MSG="add foo"
MSG ?= auto

help: ## Показать список доступных команд
	@awk 'BEGIN {FS = ":.*## "} /^[a-zA-Z0-9_-]+:.*## / {printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}' $(MAKEFILE_LIST)

env-init: ## Создать .env.dev / .env.test / .env.prod из example-файлов (не перезаписывает существующие)
	@test -f .env.dev  || cp .env.dev.example .env.dev
	@test -f .env.test || cp .env.test.example .env.test
	@test -f .env.prod || cp .env.prod.example .env.prod
	@echo "Готово: .env.dev .env.test .env.prod"

compose-config: ## Проверить слияние compose-конфигов для DEV / TEST / PROD
	$(COMPOSE_DEV) config --quiet
	$(COMPOSE_TEST) config --quiet
	$(COMPOSE_PROD) config --quiet
	@echo "compose config: OK (dev, test, prod)"

# ─── DEV ─────────────────────────────────────────────────────────────────────

dev: ## Запустить DEV-стек с Compose Watch (HMR / reload)
	@test -f .env.dev || $(MAKE) env-init
	$(COMPOSE_DEV) up --build --watch

dev-down: ## Остановить DEV-стек (volume БД сохраняется)
	$(COMPOSE_DEV) down

dev-logs: ## Логи DEV-сервисов
	$(COMPOSE_DEV) logs -f --tail=100

dev-restart: ## Пересоздать DEV-контейнеры без пересборки (после смены .env)
	$(COMPOSE_DEV) up -d --force-recreate --no-build

dev-rebuild: ## Пересобрать DEV-образы и перезапустить с Watch
	$(COMPOSE_DEV) up --build --force-recreate --watch

dev-ps: ## Статус DEV-контейнеров
	$(COMPOSE_DEV) ps

dev-clean: ## Удалить DEV-контейнеры, сеть и volume БД
	$(COMPOSE_DEV) down -v --remove-orphans

# ─── TEST ────────────────────────────────────────────────────────────────────

test: ## Все проверки в Docker (backend + frontend), exit code сохраняется
	@test -f .env.test || $(MAKE) env-init
	$(COMPOSE_TEST) run --rm --build backend
	$(COMPOSE_TEST) run --rm --build frontend
	$(COMPOSE_TEST) down -v --remove-orphans

test-backend: ## Только backend-проверки в Docker (CHECK_MODE через BACKEND_CHECK_MODE)
	@test -f .env.test || $(MAKE) env-init
	$(COMPOSE_TEST) run --rm --build backend
	$(COMPOSE_TEST) down -v --remove-orphans

test-frontend: ## Только frontend-проверки в Docker
	@test -f .env.test || $(MAKE) env-init
	$(COMPOSE_TEST) run --rm --build frontend
	$(COMPOSE_TEST) down -v --remove-orphans

lint: ## Линтеры и типы в Docker (backend lint+types, frontend types)
	@test -f .env.test || $(MAKE) env-init
	BACKEND_CHECK_MODE=lint $(COMPOSE_TEST) run --rm --build backend
	BACKEND_CHECK_MODE=types $(COMPOSE_TEST) run --rm backend
	FRONTEND_CHECK_MODE=types $(COMPOSE_TEST) run --rm --build frontend
	$(COMPOSE_TEST) down -v --remove-orphans

check: test ## Алиас: полный прогон TEST-окружения

# ─── Миграции ────────────────────────────────────────────────────────────────

migrate-dev: ## Применить миграции Alembic в DEV
	$(COMPOSE_DEV) exec backend alembic upgrade head

migration-dev: ## Создать миграцию в DEV (файлы на хосте через bind mount). MSG="описание"
	$(COMPOSE_DEV) exec backend alembic revision --autogenerate -m "$(MSG)"

migrate-prod: ## Применить миграции Alembic в PROD (обычно уже в entrypoint)
	$(COMPOSE_PROD) exec backend alembic upgrade head

# ─── PROD ────────────────────────────────────────────────────────────────────

prod: ## Запустить production-стек
	@test -f .env.prod || $(MAKE) env-init
	$(COMPOSE_PROD) up -d --build

prod-build: ## Собрать production-образы без запуска
	@test -f .env.prod || $(MAKE) env-init
	$(COMPOSE_PROD) build

prod-down: ## Остановить PROD-стек (volume БД сохраняется)
	$(COMPOSE_PROD) down

prod-restart: ## Пересоздать PROD-контейнеры без пересборки
	$(COMPOSE_PROD) up -d --force-recreate --no-build

prod-logs: ## Логи PROD-сервисов
	$(COMPOSE_PROD) logs -f --tail=100

prod-ps: ## Статус PROD-контейнеров
	$(COMPOSE_PROD) ps

prod-clean: ## Удалить PROD-контейнеры, сеть и volume БД
	$(COMPOSE_PROD) down -v --remove-orphans

backup-db: ## SQL-дамп PROD-БД в backups/
	@mkdir -p backups
	@set -a && [ -f .env.prod ] && . ./.env.prod; set +a; \
	FILE="backups/keitaro_manager_$$(date +%Y%m%d_%H%M%S).sql"; \
	$(COMPOSE_PROD) exec -T postgres pg_dump -U "$${POSTGRES_USER:-postgres}" "$${POSTGRES_DB:-keitaro_manager}" > "$$FILE"; \
	echo "Бэкап сохранён: $$FILE"

# ─── Совместимость со старыми командами ──────────────────────────────────────

up: prod ## Алиас: make prod
down: prod-down ## Алиас: make prod-down
rebuild: prod-build ## Алиас: пересборка prod-образов + up
	$(COMPOSE_PROD) up -d --build
ps: prod-ps ## Алиас: make prod-ps
logs: prod-logs ## Алиас: make prod-logs
migrate: migrate-prod ## Алиас: make migrate-prod

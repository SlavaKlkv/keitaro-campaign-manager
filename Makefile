.PHONY: help up down rebuild ps logs check lint test-backend test-frontend migrate backup-db

# Значения по умолчанию для резервного копирования БД
POSTGRES_USER ?= postgres
POSTGRES_DB ?= keitaro_manager

help: ## Показать список доступных команд
	@awk 'BEGIN {FS = ":.*## "} /^[a-zA-Z0-9_-]+:.*## / {printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2}' $(MAKEFILE_LIST)

up: ## Запустить все сервисы в фоне
	docker compose up -d

down: ## Остановить и удалить контейнеры стека
	docker compose down

rebuild: ## Пересобрать образы и перезапустить стек
	docker compose up -d --build

ps: ## Показать статус контейнеров
	docker compose ps

logs: ## Смотреть логи всех сервисов в реальном времени
	docker compose logs -f --tail=100

lint: ## Проверить стиль, форматирование и типы (ruff, mypy, pyright, tsc)
	cd backend && .venv/bin/ruff check app tests alembic ../scripts
	cd backend && .venv/bin/ruff format --check app tests alembic ../scripts
	backend/.venv/bin/mypy backend/app backend/tests backend/alembic scripts
	backend/.venv/bin/pyright
	cd frontend && npx tsc --noEmit

test-backend: ## Запустить тесты backend
	cd backend && .venv/bin/pytest

test-frontend: ## Запустить тесты frontend
	cd frontend && npm test

check: lint test-backend test-frontend ## Выполнить все проверки качества кода и тесты

migrate: ## Применить миграции Alembic внутри контейнера backend
	docker compose exec backend alembic upgrade head

backup-db: ## Создать SQL-дамп базы данных в каталоге backups/
	@mkdir -p backups
	@set -a && [ -f .env ] && . ./.env; set +a; \
	FILE="backups/keitaro_manager_$$(date +%Y%m%d_%H%M%S).sql"; \
	docker compose exec -T postgres pg_dump -U "$${POSTGRES_USER:-postgres}" "$${POSTGRES_DB:-keitaro_manager}" > "$$FILE"; \
	echo "Бэкап сохранён: $$FILE"

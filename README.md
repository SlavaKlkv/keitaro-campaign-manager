<h1 align="center">Keitaro Campaign Manager</h1>

<p align="center">
  <a href="https://www.python.org/"><img src="https://img.shields.io/badge/Python-3.14-3776AB?logo=python&amp;logoColor=white" alt="Python 3.14"></a>
  <a href="https://fastapi.tiangolo.com/"><img src="https://img.shields.io/badge/FastAPI-0.115%2B-009688?logo=fastapi&amp;logoColor=white" alt="FastAPI 0.115+"></a>
  <a href="https://www.postgresql.org/"><img src="https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&amp;logoColor=white" alt="PostgreSQL 16"></a>
  <a href="https://react.dev/"><img src="https://img.shields.io/badge/React-18-61DAFB?logo=react&amp;logoColor=black" alt="React 18"></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-5.6%2B-3178C6?logo=typescript&amp;logoColor=white" alt="TypeScript 5.6+"></a>
  <a href="https://vite.dev/"><img src="https://img.shields.io/badge/Vite-7.3-646CFF?logo=vite&amp;logoColor=white" alt="Vite 7.3"></a>
  <a href="https://docs.docker.com/compose/"><img src="https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&amp;logoColor=white" alt="Docker Compose"></a>
  <a href="https://github.com/SlavaKlkv/keitaro-campaign-manager/actions/workflows/ci.yml"><img src="https://github.com/SlavaKlkv/keitaro-campaign-manager/actions/workflows/ci.yml/badge.svg?branch=develop" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-yellow.svg" alt="License: MIT"></a>
</p>

<p align="center">
  <strong>KT Studio</strong> — веб-сервис для быстрого создания рекламных кампаний и управления потоками и долями офферов в трекере <strong>Keitaro</strong> через Admin API v1.
</p>

---

## Демо

https://github.com/user-attachments/assets/0f26eaf8-49df-4e05-b80c-6ca52361dacb

*Переключение тем (тёмная → светлая → системная) → создание кампании (`Geo` `ES` → `AU`, автокомплит `Offer`) → переход в редактор (`Открыть в редакторе`) → добавление офферов (`ADD`) → ввод `Share` и закрепление `Pin` с пересчётом `38% / 37% / 25%` → отправка в трекер (`PUSH TO KT`) → удаление и откат черновика (`REMOVE` → `CANCEL`) → предпросмотр пакетных операций («Операции») → каталог «Справочники» → журнал операций в PostgreSQL.*

<details>
<summary>Полная запись всех сценариев (~3 мин)</summary>

https://github.com/user-attachments/assets/e97383e3-8c49-4af1-bb46-6cb16e0c1a13

</details>

## Архитектура

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/architecture-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/architecture-light.svg">
  <img alt="Архитектура KT Studio" src="docs/assets/architecture-light.svg" width="100%">
</picture>

React-интерфейс обращается к FastAPI через Nginx; backend выполняет запросы к
Keitaro Admin API. Кампании, потоки и офферы остаются в Keitaro. PostgreSQL хранит
журнал операций, шаблоны и снимки состава офферов. В режиме демо внешний трекер
заменяется встроенным адаптером в памяти процесса.

## Возможности

| Раздел | Сценарии |
| --- | --- |
| **Создание** | Одна кампания, пакет из списка/CSV или клонирование по GEO. Домены, группы, источники и офферы загружаются из трекера. После создания можно открыть кампанию в Keitaro или редакторе. |
| **Редактор** | Поиск кампании, параметры и статус, порядок потоков и GEO-фильтры. Состав и доли офферов — в локальном черновике. Создание/удаление потоков и удаление кампании — в админке Keitaro. |
| **Операции** | Замена/отключение офферов, статусы кампаний, смена доменов, GEO и URL потоков, сравнение с эталоном, поиск использования оффера, экспорт и проверка здоровья кампаний. |
| **Справочники** | Поиск офферов, групп, доменов и источников; карточка оффера и кампании, в которых он используется. |
| **Журнал** | История изменений с фильтрами, пагинацией, оператором, diff, экспортом CSV/JSON и восстановлением состава офферов в черновик. |

### Создание кампании

Одиночное создание настраивает ротацию «По позиции», модель затрат CPC и два потока:

1. **Flow 1** принимает выбранный GEO и отправляет посетителя на `SAFE_REDIRECT_URL` (по умолчанию Google).
2. **Flow 2** направляет остальных посетителей на выбранный оффер с долей 100%.

### Черновик редактора

- `FETCH STREAMS FROM KT` загружает актуальное состояние; при наличии правок запрашивает подтверждение сброса.
- `ADD`, `REMOVE` и `BRING BACK` меняют состав локально. Удалённый оффер получает 0%; `SHOW ALL OFFERS` показывает также ранее удалённые офферы.
- `Pin` закрепляет долю. Незакреплённые офферы делят остаток поровну; округление сохраняет сумму 100%. Ручной ввод доли пересчитывает остальные незакреплённые строки.
- `PUSH TO KT` сохраняет выбранный поток. Backend проверяет сумму долей, отсутствие дубликатов, существование офферов и схему `landings`. Ошибка сохраняет черновик; успешный PUSH не сбрасывает черновики соседних потоков.
- `CANCEL` сбрасывает правки потока. `Cmd/Ctrl+S` сохраняет первый подходящий изменённый поток, `Esc` отменяет несохранённые черновики.

Переключение кампании или вкладки защищено подтверждением, закрытие страницы —
предупреждением браузера. Смена профиля с несохранённым черновиком недоступна.
Шаблоны, журнал и снимки офферов разделены по профилям трекера.

## API

Backend предоставляет **41 операцию в 8 группах**. Ниже охвачены все группы,
а схемы запросов, параметры, ответы и коды ошибок доступны в
[Swagger UI](http://localhost:8000/docs) и [OpenAPI JSON](http://localhost:8000/openapi.json).
Контракт формируется из текущих FastAPI-роутеров; таблица служит обзором сценариев,
а не отдельной копией спецификации. Адреса приведены для стандартного `BACKEND_PORT=8000`.

| Группа Swagger | Операций | Назначение |
| --- | ---: | --- |
| [health](http://localhost:8000/docs#/health) | 1 | Состояние API и БД; не проверяет соединение с Keitaro |
| [meta](http://localhost:8000/docs#/meta) | 2 | Справочники с TTL-кэшем и список профилей трекера |
| [offers](http://localhost:8000/docs#/offers) | 2 | Карточка оффера и поиск его использования |
| [campaigns](http://localhost:8000/docs#/campaigns) | 11 | Создание и чтение кампаний, статусы, загрузка потоков, порядок и доли офферов, проверка здоровья и уведомления |
| [streams](http://localhost:8000/docs#/streams) | 6 | Создание, чтение, изменение, удаление и включение/пауза отдельных потоков |
| [bulk](http://localhost:8000/docs#/bulk) | 12 | Пакетное создание, клонирование по GEO, замены, статусы, домены, фильтры/URL, сравнение/выравнивание и экспорт |
| [templates](http://localhost:8000/docs#/templates) | 3 | Список, сохранение и удаление шаблонов кампаний и пресетов сплитов |
| [logs](http://localhost:8000/docs#/logs) | 4 | Журнал с фильтрами и пагинацией, списки операторов и типов операций, экспорт CSV/JSON |

Заголовок `X-Keitaro-Profile` выбирает профиль; без него используется `default`.
`X-Actor` задаёт имя оператора для журнала, а при включённой HTTP Basic Auth
оператор определяется по подтверждённому логину. Ответы содержат `X-Request-ID`
для сопоставления с логами. Список журнала также возвращает `X-Total-Count`.

## Окружения DEV → TEST → PROD

| Окружение | Compose | Project name | Назначение |
| --- | --- | --- | --- |
| **DEV** | [`docker-compose.yml`](docker-compose.yml) + [`docker-compose.dev.yml`](docker-compose.dev.yml) | `kcm-dev` | Разработка в Docker: Compose Watch, uvicorn `--reload`, Vite HMR |
| **TEST** | base + [`docker-compose.test.yml`](docker-compose.test.yml) | `kcm-test` | Изолированные автотесты и линтеры; контейнеры завершаются после проверок |
| **PROD** | только [`docker-compose.yml`](docker-compose.yml) | `kcm-prod` | Production-образы: FastAPI + Nginx, без Watch/bind-mount исходников |

Overrides подключаются явно через Makefile — dev-настройки не попадают в production-запуск.
Окружения изолированы project name, сетями, volumes PostgreSQL и портами; их можно
запускать одновременно.

### Стадии Dockerfile

Один Dockerfile на сервис, цель задаётся через `build.target`:

| Стадия | Backend | Frontend |
| --- | --- | --- |
| `deps-*` / `deps` | `uv sync --frozen` (prod / +dev) | `npm ci` по lock-файлу |
| `dev` | uvicorn `--reload`, dev-зависимости | Vite Dev Server + HMR |
| `test` | ruff, mypy, pyright, pytest+cov | tsc, Vitest, `npm run build` |
| `prod` | uvicorn без reload, без dev-пакетов | Nginx + собранный `dist` |

### Первоначальная настройка

```bash
make env-init
```

Создаются [`.env.dev`](.env.dev.example), [`.env.test`](.env.test.example), [`.env.prod`](.env.prod.example)
из example-файлов (существующие не перезаписываются). Секреты в Git не коммитятся.

| Режим Keitaro | Настройки |
| --- | --- |
| Реальный трекер / тестовый стенд | `DEMO_MODE=false`, `KEITARO_BASE_URL`, `KEITARO_API_KEY` |
| Встроенное демо без ключа | `DEMO_MODE=true`; состояние demo-адаптера сбрасывается при перезапуске/reload backend |

Для общего тестового стенда задайте `CAMPAIGN_NAME_PREFIX=test_фамилия_`.

### Ежедневная разработка (DEV)

Python, Node и зависимости приложений на хосте не обязательны:

```bash
make dev
```

| Сервис | Адрес (порты из `.env.dev`) |
| --- | --- |
| Vite (HMR) | [localhost:5173](http://localhost:5173) |
| Swagger UI | [localhost:8000/docs](http://localhost:8000/docs) |
| Health | [localhost:8000/health](http://localhost:8000/health) |

**Compose Watch**

| Изменение | Действие |
| --- | --- |
| `backend/app`, `backend/tests`, `frontend/src`, `public`, `index.html` | sync → uvicorn reload / Vite HMR |
| `alembic.ini`, `entrypoint.sh`, `vite.config.ts`, `tsconfig.json` | sync+restart |
| `pyproject.toml`, `uv.lock`, `package.json`, `package-lock.json`, `Dockerfile` | rebuild образа сервиса |

Из `sync` исключены `node_modules`, `.venv`, кеши, `dist` и подобные артефакты.
Каталог [`backend/alembic`](backend/alembic) смонтирован bind mount’ом: миграции,
созданные в контейнере, сразу появляются на хосте (Watch синхронизирует только host→container).

| Ситуация | Команда |
| --- | --- |
| Смена переменных в `.env.dev` | `make dev-restart` (пересоздание без rebuild) |
| Принудительная пересборка | `make dev-rebuild` |
| Логи / статус / остановка | `make dev-logs` / `make dev-ps` / `make dev-down` |

### Автотесты (TEST)

```bash
make test              # backend + frontend в Docker
make test-backend      # pytest-cov, ruff, mypy, pyright + PostgreSQL
make test-frontend     # Vitest, tsc, production build
make lint              # только линтеры и типы
make check             # алиас make test
```

TEST использует отдельную БД (`keitaro_manager_test`), `DEMO_MODE=true` и не пишет
в volumes DEV/PROD. Моки Keitaro и изоляция тестов сохранены. Покрытие backend —
`fail_under = 90` через pytest-cov.

### Production и предрелизная проверка

```bash
make prod              # сборка и запуск prod-стека
make prod-build        # только образы
make prod-logs         # логи
make prod-down         # остановка (volume БД сохраняется)
make backup-db         # SQL-дамп PROD-БД в backups/
```

| Сервис | Адрес (порты из `.env.prod`, не пересекаются с DEV) |
| --- | --- |
| Nginx + UI | [localhost:3080](http://localhost:3080) |
| Backend API | [localhost:8001](http://localhost:8001) |
| Health | [localhost:8001/health](http://localhost:8001/health) |

Отдельного staging нет: для ручной проверки перед релизом используйте production-образы
с тестовыми значениями в `.env.prod` (например `DEMO_MODE=true`).

### Миграции

```bash
make migrate-dev                    # alembic upgrade head в DEV
make migration-dev MSG="описание"   # autogenerate; файл на хосте через bind mount
make migrate-prod                   # вручную в PROD (entrypoint уже делает upgrade head)
```

### Настройки

Шаблоны: [`.env.example`](.env.example) (хост без Docker), [`.env.dev.example`](.env.dev.example),
[`.env.test.example`](.env.test.example), [`.env.prod.example`](.env.prod.example).

| Настройки | Назначение |
| --- | --- |
| `KEITARO_BASE_URL`, `KEITARO_API_KEY`, `DEMO_MODE` | Трекер или встроенное демо; суффиксы `/admin`, `/admin_api`, `/admin_api/v1` нормализуются |
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` | PostgreSQL; в Compose `DATABASE_URL` backend собирается из них |
| `DATABASE_URL` | Подключение БД при локальном запуске backend без Docker |
| `BACKEND_PORT`, `FRONTEND_PORT` | Порты на хосте (DEV: 8000/5173, PROD: 8001/3080) |
| `VITE_API_BASE_URL` | Цель прокси Vite; в DEV-Docker задаётся `http://backend:8000` |
| `KEITARO_CACHE_TTL_SECONDS` | TTL справочников; `refresh=true` принудительно обновляет |
| `KEITARO_MAX_CONCURRENT_REQUESTS`, `KEITARO_CIRCUIT_FAILURE_THRESHOLD`, `KEITARO_CIRCUIT_COOLDOWN_SECONDS` | Лимит параллелизма к Keitaro и circuit breaker (без ретраев на timeout) |
| `CAMPAIGN_NAME_PREFIX`, `SAFE_REDIRECT_URL`, `DEFAULT_*_ID` | Префикс имён, редирект, предпочтительные ID |
| `AUTH_USERNAME`, `AUTH_PASSWORD` | HTTP Basic Auth; `/health` остаётся открытым |
| `KEITARO_PROFILES_JSON` | Дополнительные трекеры |
| `HEALTH_MONITOR_INTERVAL_SECONDS` | Период фоновой проверки; `0` — выкл. |
| `ALERT_WEBHOOK_URL`, `ALERT_TELEGRAM_*` | Каналы алертов |

Полный список команд: `make help`.

## Локальная разработка без Docker

Требуются Python 3.14, Node.js 24 LTS и PostgreSQL. Из корня репозитория:

```bash
cp .env.example .env
(cd backend && uv sync --frozen --extra dev)
(cd backend && uv run alembic upgrade head)
(cd backend && uv run uvicorn app.main:app --reload --port 8000)
```

В другом терминале:

```bash
npm --prefix frontend ci
npm --prefix frontend run dev
```

Проверки на хосте (если установлены локальные зависимости):

```bash
cd backend && .venv/bin/ruff check app tests alembic ../scripts
cd backend && .venv/bin/ruff format --check app tests alembic ../scripts
backend/.venv/bin/mypy backend/app backend/tests backend/alembic scripts
backend/.venv/bin/pyright
cd backend && .venv/bin/pytest
cd frontend && npx tsc --noEmit && npm test
```

Backend-тесты используют подменённый клиент Keitaro и SQLite; конкурентные
интеграционные тесты — `TEST_DATABASE_URL` на PostgreSQL (в Docker TEST и CI).
Frontend-тесты проверяют доли, HTTP-клиент и компоненты. Production использует
PostgreSQL и миграции Alembic.

## Одновременное редактирование и async

Весь runtime-доступ к БД использует SQLAlchemy `AsyncEngine` / `AsyncSession`
и асинхронный psycopg 3. Сессия выделяется на запрос; параллельные обращения
к Keitaro не разделяют SQL-операции одной сессии. Миграции Alembic выполняются
отдельной административной командой.

Загрузка кампании/потоков возвращает `revision`. При изменении или удалении
существующей кампании и её потоков клиент передаёт эту версию в `If-Match`.
Для массовых операций передаётся `expected_versions` — карта ID кампаний
и версий из `versions` предпросмотра. Для статусов и клонирования версии
получаются при выборе кампаний через GET кампании. Создание новой кампании
не требует версии.

Перед записью backend получает PostgreSQL advisory lock на кампанию и сравнивает
версию с текущими настройками трекера. Блокировка общая для процессов backend
и профилей одного трекера; другие кампании остаются доступны. Отдельный пул
блокировок работает без открытой SQL-транзакции во время HTTP-запросов.
Все версии массового плана проверяются до первой записи.

- `428 campaign_version_required` — версия не передана.
- `409 campaign_busy` — кампания уже сохраняется другим запросом.
- `409 campaign_version_conflict` — настройки изменились после загрузки.
- `409 campaign_scope_changed` — состав массового плана изменился.

Редактор сохраняет введённые доли при конфликте. Явный FETCH загружает актуальные
данные с подтверждением сброса черновика. Фоновое обновление не подменяет версию
несохранённых изменений. Статистика и временные метки не влияют на версию.

## Ограничения

- При ошибке создания потоков backend пытается удалить недостроенную кампанию. Это компенсация нескольких запросов к Keitaro, а не общая транзакция с трекером.
- Предпросмотр массовых операций привязан к параметрам формы; их изменение требует нового расчёта. Версии обнаруживают изменения после загрузки. Блокировки координируют записи через это приложение: прямое изменение в Keitaro между последней проверкой и записью не защищено атомарным compare-and-swap API трекера.
- Сравнение не является полным сравнением всех настроек кампании; выравнивание переносит офферы в потоки со схемой `landings`, сохраняя остальные настройки.
- Тестовый эмулятор не реализует отчёты `POST /report/build`; приложение не рассчитывает прибыльность и не выполняет автоматическую оптимизацию по статистике.

## Структура проекта

```text
keitaro-campaign-manager/
├── backend/
│   ├── alembic/                 # Миграции Alembic (operation_logs, stream_offer_snapshots, campaign_templates)
│   ├── app/
│   │   ├── api/                 # health.py и v1/ (meta, campaigns, streams, offers, bulk, templates, logs)
│   │   ├── auth.py              # Контекст оператора (X-Actor) и опциональная HTTP Basic-авторизация
│   │   ├── concurrency.py       # Версионирование кампаний и PostgreSQL advisory locks
│   │   ├── config.py            # Конфигурация и нормализация KEITARO_BASE_URL
│   │   ├── database.py          # Подключение SQLAlchemy и запись логов
│   │   ├── demo_keitaro.py      # Встроенный in-memory адаптер для DEMO_MODE
│   │   ├── guarded_client.py    # Ограничение параллелизма и circuit breaker к Keitaro
│   │   ├── keitaro.py           # Асинхронный клиент Keitaro Admin API
│   │   ├── main.py              # Приложение FastAPI, lifespan-мониторинг и CORS
│   │   ├── models.py            # ORM-модели OperationLog, StreamOfferSnapshot, CampaignTemplate
│   │   ├── monitor.py           # Фоновый и ручной Health-мониторинг (Webhook / Telegram)
│   │   ├── profiles.py          # Профили трекеров Keitaro (X-Keitaro-Profile)
│   │   ├── schemas/             # Контракты по областям: кампании, потоки, справочники, bulk, история
│   │   └── services/            # Доменные операции; bulk_ops/ — отдельные массовые сценарии
│   ├── tests/
│   │   ├── unit/                # Unit-тесты конфига и клиента Keitaro
│   │   ├── api/                 # API-тесты с подменённым клиентом Keitaro
│   │   └── integration/         # Интеграционные тесты конкурентных записей на PostgreSQL
│   ├── Dockerfile
│   ├── pyproject.toml
│   └── uv.lock                 # Зафиксированные версии зависимостей (uv sync --frozen)
├── frontend/
│   ├── public/favicon.svg
│   ├── src/
│   │   ├── api/                 # client.ts — фасад; HTTP, runtime-контекст и методы по областям
│   │   ├── components/          # CampaignCreator, CampaignEditor, BulkOperations, ReferencesCatalog, OperationLogs; bulk/, creator/, editor/, references/
│   │   ├── hooks/               # Общие хуки, включая useConfirmDialog
│   │   ├── styles/              # global.css — порядок подключения; правила по разделам
│   │   ├── types/               # TypeScript-контракты по областям API
│   │   └── utils/               # weights.ts, weights.test.ts
│   ├── Dockerfile
│   ├── nginx.conf
│   └── package.json
├── scripts/
│   ├── record_demo.py           # Скрипт записи короткого демо-ролика через Playwright
│   └── record_demo_full.py      # Скрипт записи полного демо-ролика через Playwright
├── .env.example                 # Хост без Docker
├── .env.dev.example / .env.test.example / .env.prod.example
├── docker-compose.yml           # PROD (base)
├── docker-compose.dev.yml       # Override DEV (Watch, HMR)
├── docker-compose.test.yml      # Override TEST
└── Makefile                     # make dev | test | prod | …
```

## Границы модулей

| Область | Организация |
| --- | --- |
| Backend-контракты | [schemas](backend/app/schemas/) группирует модели по предметным областям; публичные импорты сохранены через фасад |
| Массовые операции | [bulk_ops](backend/app/services/bulk_ops/) разделяет создание/клонирование, офферы, статусы, домены, потоки и экспорт; preview/apply одной операции находятся рядом |
| Роутеры кампаний | Создание/чтение, health и редактор потоков зарегистрированы отдельно с сохранением URL и OpenAPI |
| Frontend API | [api](frontend/src/api/) разделяет HTTP/ошибки, контекст оператора/профиля и методы предметных областей |
| Справочники | [references](frontend/src/components/references/) отделяет загрузку деталей от панелей и таблиц |
| Создание и редактор | Шаблоны кампаний, CRUD потоков, пресеты сплита, горячие клавиши и таблица долей имеют самостоятельные компоненты/hooks |
| Стили | [global.css](frontend/src/styles/global.css) задаёт порядок импортов. Разделение сохраняет исходный каскад CSS |

Компоненты страниц собирают пользовательские сценарии из предметных компонентов и hooks.
Публичные фасады API и схем отделяют внешние импорты от внутренней структуры модулей.

## Лицензия

Проект распространяется под лицензией MIT — подробности см. в файле [LICENSE](LICENSE).

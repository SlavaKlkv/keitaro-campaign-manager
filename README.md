<h1 align="center">Keitaro Campaign Manager</h1>

<p align="center">
  <a href="https://www.python.org/"><img src="https://img.shields.io/badge/Python-3.14-3776AB?logo=python&amp;logoColor=white" alt="Python 3.14"></a>
  <a href="https://fastapi.tiangolo.com/"><img src="https://img.shields.io/badge/FastAPI-0.115%2B-009688?logo=fastapi&amp;logoColor=white" alt="FastAPI 0.115+"></a>
  <a href="https://www.postgresql.org/"><img src="https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&amp;logoColor=white" alt="PostgreSQL 16"></a>
  <a href="https://react.dev/"><img src="https://img.shields.io/badge/React-18-61DAFB?logo=react&amp;logoColor=black" alt="React 18"></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-5.6-3178C6?logo=typescript&amp;logoColor=white" alt="TypeScript 5.6"></a>
  <a href="https://vite.dev/"><img src="https://img.shields.io/badge/Vite-5.4-646CFF?logo=vite&amp;logoColor=white" alt="Vite 5.4"></a>
  <a href="https://docs.docker.com/compose/"><img src="https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&amp;logoColor=white" alt="Docker Compose"></a>
</p>

<p align="center">
  <strong>KT Studio</strong> — веб-сервис для быстрого создания рекламных кампаний и управления потоками и долями офферов в трекере <strong>Keitaro</strong> через Admin API v1.
</p>

---

## Демо

https://github.com/user-attachments/assets/a9244528-ec0c-4ade-8c2e-40d32eadb935

*Переключение тем (тёмная → светлая → системная) → создание кампании (`Geo` `ES` → `AU`, автокомплит `Offer`) → переход в редактор (`Открыть в редакторе`) → добавление офферов (`ADD`) → ввод `Share` и закрепление `Pin` с пересчётом `38% / 37% / 25%` → отправка в трекер (`PUSH TO KT`) → удаление и откат черновика (`REMOVE` → `CANCEL`) → предпросмотр пакетных операций («Операции») → журнал операций в PostgreSQL.*

Локальная запись: [`docs/assets/demo.mp4`](docs/assets/demo.mp4).

## Архитектура

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/architecture-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/architecture-light.svg">
  <img alt="Архитектура KT Studio" src="docs/assets/architecture-light.svg" width="100%">
</picture>

| Эндпоинт | Назначение |
| --- | --- |
| `GET /health` | Проверка состояния API и подключения к PostgreSQL |
| `GET /api/v1/meta` | Справочники Keitaro: домены, группы, источники трафика и офферы |
| `GET /api/v1/meta/profiles` | Список сконфигурированных профилей трекера Keitaro |
| `GET /api/v1/campaigns` | Список кампаний Keitaro |
| `POST /api/v1/campaigns` | Создание кампании с двумя потоками и запись в журнал |
| `GET /api/v1/campaigns/{id}/streams` | Загрузка потоков и офферов выбранной кампании |
| `PUT /api/v1/campaigns/{id}/streams/reorder` | Изменение порядка потоков (`position`) в кампании |
| `PUT /api/v1/campaigns/{id}/streams/{stream_id}/offers` | Обновление состава и долей офферов потока в Keitaro |
| `POST /api/v1/campaigns/diff` · `/diff/align` | Сравнение эталонной кампании с целевыми и выравнивание офферов |
| `POST /api/v1/campaigns/bulk-stream-update/preview` · `/apply` | Пакетное обновление Redirect URL и GEO-фильтров потоков |
| `GET /api/v1/campaigns/export` | Экспорт конфигураций кампаний и потоков в JSON или CSV |
| `POST /api/v1/campaigns/health/notify` | Аудит здоровья кампаний и отправка отчёта в Webhook / Telegram |
| `GET /api/v1/templates` · `POST` · `DELETE` | Шаблоны кампаний и пресеты сплитов офферов в PostgreSQL |
| `DELETE /api/v1/campaigns/{id}` | Удаление кампании из Keitaro |
| `GET /api/v1/logs` · `GET /api/v1/logs/export` | Фильтры, пагинация и экспорт журнала операций (`operation_logs`) |

## Возможности

| Раздел интерфейса | Как работает |
| --- | --- |
| **Создание** | Три режима: **Одна кампания**, **Пакет** (`Название, GEO, Offer ID` или CSV) и **По GEO** (клонирование на набор стран). Одна кампания создаётся с ротацией «По позиции» и `CPC`: **Flow 1** фильтрует страну и редиректит на безопасный URL, **Flow 2** ведёт на оффер со `100%` веса. После создания — `VIEW IN KT` и «Открыть в редакторе». |
| **Редактор** | Поиск кампании по ID/имени/алиасу, `FETCH STREAMS FROM KT`, `VIEW IN KT`, переключатель `SHOW ALL OFFERS`, изменение порядка потоков (`↑` / `↓` для `position`), сохранение/применение пресетов сплитов, защита от потери черновика (`beforeunload` + подтверждение переключения) и горячие клавиши (`Cmd/Ctrl+S`, `Esc`). Все правки живут в локальном черновике (`draft`) с подсветкой изменений: `ADD` добавляет оффер, `REMOVE` переводит долю в `0%` со статусом `(removed)` и кнопкой `BRING BACK`. Ручной ввод `Share` сразу пересчитывает доли остальных незакреплённых активных офферов до `100%`, а кнопка `Pin` фиксирует выбранную долю при последующих `ADD`, `REMOVE`, `BRING BACK` и правках других офферов; остаток `100 - sum(fixed)` делится поровну с распределением `+1%` сверху вниз. Интерактивный пересчёт выполняется единым алгоритмом на frontend ([`frontend/src/utils/weights.ts`](frontend/src/utils/weights.ts)) для мгновенного отклика без сетевых задержек, а backend при `PUT /api/v1/campaigns/{id}/streams/{stream_id}/offers` авторитетно валидирует итоговые инварианты (сумма активных долей `100%`, отсутствие дубликатов, существование офферов и схему `landings`). Во время `PUSH TO KT` редактирование потока блокируется, при ошибке API черновик сохраняется; `CANCEL` откатывает правки. |
| **Операции** | Пакетные правки существующих кампаний: замена/отключение оффера, включение и пауза, смена домена, фильтры и URL потоков, сравнение и выравнивание с эталоном, поиск «где используется оффер», удаление тестовых по префиксу; плюс экспорт конфигураций (JSON / CSV) и ручной Health-отчёт. |
| **Журнал** | Просмотр истории операций из таблицы `operation_logs` в PostgreSQL с фильтрами, пагинацией, отображением оператора (`X-Actor`), экспортом в CSV/JSON и откатом в черновик. |

## Быстрый старт (Docker Compose)

1. Скопируйте [`.env.example`](.env.example) в `.env` и заполните `KEITARO_BASE_URL` и `KEITARO_API_KEY`:

```bash
cp .env.example .env
```

2. Запустите PostgreSQL, backend и frontend одной командой (миграции Alembic применяются автоматически при старте `backend`):

```bash
docker compose up --build -d
```

| Сервис / поверхность | Адрес |
| --- | --- |
| Веб-интерфейс (`frontend`, Nginx) | `http://localhost:5173` |
| Backend API и Swagger UI | `http://localhost:8000/docs` |
| Healthcheck API и БД | `http://localhost:8000/health` |

### Переменные окружения

| Переменная | Назначение | Значение по умолчанию в [`.env.example`](.env.example) |
| --- | --- | --- |
| `KEITARO_BASE_URL` | Базовый URL трекера Keitaro (суффиксы `/admin`, `/admin_api/v1` нормализуются автоматически) | `https://keitaro-for-tests.etolegko.com` |
| `KEITARO_API_KEY` | Ключ Admin API v1 Keitaro | `""` |
| `POSTGRES_DB` | Имя базы данных PostgreSQL | `keitaro_manager` |
| `POSTGRES_USER` | Пользователь PostgreSQL | `postgres` |
| `POSTGRES_PASSWORD` | Пароль PostgreSQL | `postgres` |
| `DATABASE_URL` | Строка подключения SQLAlchemy (в Docker Compose переопределяется на сервис `postgres`) | `postgresql+psycopg://postgres:postgres@localhost:5432/keitaro_manager` |
| `BACKEND_PORT` | Внешний порт контейнера `backend` | `8000` |
| `FRONTEND_PORT` | Внешний порт контейнера `frontend` | `5173` |
| `VITE_API_BASE_URL` | Адрес backend API для локального Vite dev-сервера | `http://localhost:8000` |
| `AUTH_USERNAME` / `AUTH_PASSWORD` | Опциональная HTTP Basic-авторизация для `/api/v1/*` | `""` |
| `KEITARO_PROFILES_JSON` | JSON-массив дополнительных профилей трекера Keitaro (`id`, `name`, `base_url`, `api_key`, `demo_mode`) | `""` |
| `HEALTH_MONITOR_INTERVAL_SECONDS` | Интервал фонового Health-мониторинга в секундах (`0` = выключен) | `0` |
| `ALERT_WEBHOOK_URL` | Webhook URL для доставки алертов Health-мониторинга | `""` |
| `ALERT_TELEGRAM_BOT_TOKEN` / `ALERT_TELEGRAM_CHAT_ID` | Токен и chat ID Telegram-бота для алертов Health-мониторинга | `""` |

## Локальная разработка и тесты

### Backend

Нужны [uv](https://docs.astral.sh/uv/) и Python 3.14. Зависимости ставятся строго по [`backend/uv.lock`](backend/uv.lock) (`--frozen` — как в Docker и CI):

```bash
cd backend
uv sync --frozen --extra dev
uv run alembic upgrade head
uv run uvicorn app.main:app --reload --port 8000
```

Запуск unit- и API-тестов (изолированы от живого Keitaro через `httpx.MockTransport` и in-memory SQLite):

```bash
cd backend
uv run pytest -v
```

### Frontend

```bash
cd frontend
npm install
npm run dev
```

Проверка типов, unit-тесты пересчёта долей и production-сборка:

```bash
cd frontend
npm test
npm run build
```

### Миграции Alembic

Создать новую миграцию (из каталога `backend/`):

```bash
alembic revision --autogenerate -m "описание изменений"
```

Применить миграции:

```bash
alembic upgrade head
```

## Структура проекта

```text
keitaro-campaign-manager/
├── backend/
│   ├── alembic/                 # Миграции Alembic (operation_logs, stream_offer_snapshots, campaign_templates)
│   ├── app/
│   │   ├── api/                 # health.py и v1/ (meta, campaigns, streams, offers, bulk, templates, logs)
│   │   ├── auth.py              # Контекст оператора (X-Actor) и опциональная HTTP Basic-авторизация
│   │   ├── config.py            # Конфигурация и нормализация KEITARO_BASE_URL
│   │   ├── database.py          # Подключение SQLAlchemy и запись логов
│   │   ├── keitaro.py           # Асинхронный клиент Keitaro Admin API
│   │   ├── main.py              # Приложение FastAPI, lifespan-мониторинг и CORS
│   │   ├── models.py            # ORM-модели OperationLog, StreamOfferSnapshot, CampaignTemplate
│   │   ├── monitor.py           # Фоновый и ручной Health-мониторинг (Webhook / Telegram)
│   │   ├── profiles.py          # Профили трекеров Keitaro (X-Keitaro-Profile)
│   │   └── schemas.py           # Pydantic-схемы API
│   ├── tests/
│   │   ├── unit/                # Unit-тесты конфига и клиента Keitaro
│   │   └── api/                 # API-тесты с подменённым клиентом Keitaro
│   ├── Dockerfile
│   ├── pyproject.toml
│   └── uv.lock                 # Зафиксированные версии зависимостей (uv sync --frozen)
├── frontend/
│   ├── public/favicon.svg
│   ├── src/
│   │   ├── api/client.ts
│   │   ├── components/          # CampaignCreator, CampaignEditor, OperationLogs, ThemeSwitcher, Logo
│   │   ├── styles/              # tokens.css, global.css
│   │   └── utils/               # weights.ts, weights.test.ts
│   ├── Dockerfile
│   ├── nginx.conf
│   └── package.json
├── scripts/record_demo.py       # Скрипт записи демо-ролика через Playwright
├── .env.example
└── docker-compose.yml
```

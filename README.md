<h1 align="center">Keitaro Campaign Manager</h1>

<p align="center">
  <a href="https://www.python.org/"><img src="https://img.shields.io/badge/Python-3.14-3776AB?logo=python&amp;logoColor=white" alt="Python 3.14"></a>
  <a href="https://fastapi.tiangolo.com/"><img src="https://img.shields.io/badge/FastAPI-0.115%2B-009688?logo=fastapi&amp;logoColor=white" alt="FastAPI 0.115+"></a>
  <a href="https://www.postgresql.org/"><img src="https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&amp;logoColor=white" alt="PostgreSQL 16"></a>
  <a href="https://react.dev/"><img src="https://img.shields.io/badge/React-18-61DAFB?logo=react&amp;logoColor=black" alt="React 18"></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-5.6%2B-3178C6?logo=typescript&amp;logoColor=white" alt="TypeScript 5.6+"></a>
  <a href="https://vite.dev/"><img src="https://img.shields.io/badge/Vite-7.3-646CFF?logo=vite&amp;logoColor=white" alt="Vite 7.3"></a>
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

React-интерфейс обращается к FastAPI через Nginx; backend выполняет запросы к
Keitaro Admin API. Кампании, потоки и офферы остаются в Keitaro. PostgreSQL хранит
журнал операций, шаблоны и снимки состава офферов. В режиме демо внешний трекер
заменяется встроенным адаптером в памяти процесса.

## Возможности

| Раздел | Сценарии |
| --- | --- |
| **Создание** | Одна кампания, пакет из списка/CSV или клонирование по GEO. Домены, группы, источники и офферы загружаются из трекера. После создания можно открыть кампанию в Keitaro или редакторе. |
| **Редактор** | Поиск кампании, параметры и статус, порядок потоков и GEO-фильтры. Состав и доли офферов — в локальном черновике. Создание/удаление потоков и удаление кампании — в админке Keitaro; массовая очистка тестовых кампаний — во вкладке «Операции». |
| **Операции** | Замена/отключение офферов, статусы кампаний, смена доменов, GEO и URL потоков, сравнение с эталоном, поиск использования оффера, очистка по префиксу, экспорт и проверка здоровья кампаний. |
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

Backend предоставляет **42 операции в 8 группах**. Ниже охвачены все группы,
а схемы запросов, параметры, ответы и коды ошибок доступны в
[Swagger UI](http://localhost:8000/docs) и [OpenAPI JSON](http://localhost:8000/openapi.json).
Контракт формируется из текущих FastAPI-роутеров; таблица служит обзором сценариев,
а не отдельной копией спецификации. Адреса приведены для стандартного `BACKEND_PORT=8000`.

| Группа Swagger | Операций | Назначение |
| --- | ---: | --- |
| [health](http://localhost:8000/docs#/health) | 1 | Состояние API и БД; не проверяет соединение с Keitaro |
| [meta](http://localhost:8000/docs#/meta) | 2 | Справочники с TTL-кэшем и список профилей трекера |
| [offers](http://localhost:8000/docs#/offers) | 2 | Карточка оффера и поиск его использования |
| [campaigns](http://localhost:8000/docs#/campaigns) | 12 | CRUD кампаний, статусы, загрузка потоков, порядок и доли офферов, проверка здоровья и уведомления |
| [streams](http://localhost:8000/docs#/streams) | 6 | Создание, чтение, изменение, удаление и включение/пауза отдельных потоков |
| [bulk](http://localhost:8000/docs#/bulk) | 14 | Пакетное создание, клонирование по GEO, замены, статусы, домены, очистка, фильтры/URL, сравнение/выравнивание и экспорт |
| [templates](http://localhost:8000/docs#/templates) | 3 | Список, сохранение и удаление шаблонов кампаний и пресетов сплитов |
| [logs](http://localhost:8000/docs#/logs) | 2 | Журнал с фильтрами и пагинацией, экспорт CSV/JSON |

Заголовок `X-Keitaro-Profile` выбирает профиль; без него используется `default`.
`X-Actor` задаёт имя оператора для журнала, а при включённой HTTP Basic Auth
оператор определяется по подтверждённому логину. Ответы содержат `X-Request-ID`
для сопоставления с логами. Список журнала также возвращает `X-Total-Count`.

## Быстрый старт (Docker Compose)

1. Скопируйте [шаблон окружения](.env.example) в локальный файл настроек:

```bash
cp .env.example .env
```

2. Выберите режим в созданном файле настроек:

| Режим | Настройки |
| --- | --- |
| Реальный трекер / тестовый стенд | `DEMO_MODE=false`, адрес `KEITARO_BASE_URL` и ключ `KEITARO_API_KEY` |
| Встроенное демо без ключа | `DEMO_MODE=true`; операции выполняются в памяти, состояние demo-трекера сбрасывается при перезапуске backend |

Для общего тестового стенда задайте `CAMPAIGN_NAME_PREFIX=test_фамилия_`, чтобы
отличать свои кампании от чужих.

3. Запустите PostgreSQL, backend и frontend. Миграции Alembic применяются автоматически:

```bash
docker compose up --build -d
```

| Сервис / поверхность | Адрес |
| --- | --- |
| Веб-интерфейс (Nginx) | [localhost:5173](http://localhost:5173) |
| Swagger UI | [localhost:8000/docs](http://localhost:8000/docs) |
| Состояние API и БД | [localhost:8000/health](http://localhost:8000/health) |

### Настройки

Все предусмотренные шаблоном параметры перечислены в [`.env.example`](.env.example).

| Настройки | Назначение |
| --- | --- |
| `KEITARO_BASE_URL`, `KEITARO_API_KEY`, `DEMO_MODE` | Подключение к трекеру или встроенное демо. Суффиксы `/admin`, `/admin_api`, `/admin_api/v1` у адреса нормализуются |
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` | Параметры PostgreSQL. В Compose строка подключения backend собирается из них автоматически |
| `DATABASE_URL` | Подключение БД при локальном запуске backend |
| `BACKEND_PORT`, `FRONTEND_PORT` | Порты Compose: по умолчанию 8000 и 5173 |
| `VITE_API_BASE_URL` | Цель прокси локального Vite-сервера; в Docker frontend использует Nginx |
| `KEITARO_CACHE_TTL_SECONDS` | TTL справочников, по умолчанию 60 секунд; `refresh=true` принудительно обновляет их |
| `CAMPAIGN_NAME_PREFIX`, `SAFE_REDIRECT_URL`, `DEFAULT_*_ID` | Префикс имён, безопасный редирект и предпочтительные домен/группа/источник |
| `AUTH_USERNAME`, `AUTH_PASSWORD` | Вместе включают HTTP Basic Auth для API, Swagger, ReDoc и OpenAPI; проверка состояния остаётся открытой |
| `KEITARO_PROFILES_JSON` | Дополнительные трекеры: `id`, `name`, `base_url`, `api_key`, `demo_mode` |
| `HEALTH_MONITOR_INTERVAL_SECONDS` | Период проверки кампаний; 0 отключает фоновую проверку |
| `ALERT_WEBHOOK_URL`, `ALERT_TELEGRAM_BOT_TOKEN`, `ALERT_TELEGRAM_CHAT_ID` | Каналы доставки результатов проверки |

## Локальная разработка и проверки

Требуются Python 3.14, Node.js 24 LTS и PostgreSQL. Команды ниже выполняются из
корня репозитория. Перед запуском настройте окружение по инструкции выше.
Локальная БД должна быть доступна по `DATABASE_URL`; Compose-вариант уже включает БД.

Нужны [uv](https://docs.astral.sh/uv/) и Python 3.14. Зависимости backend ставятся строго по [`backend/uv.lock`](backend/uv.lock) (`--frozen` — как в Docker и CI):

```bash
(cd backend && uv sync --frozen --extra dev)
```

Применение миграций к локальной БД:

```bash
(cd backend && uv run alembic upgrade head)
```

Запуск backend:

```bash
(cd backend && uv run uvicorn app.main:app --reload --port 8000)
```

Установка frontend по lock-файлу:

```bash
npm --prefix frontend ci
```

Запуск Vite в другом терминале:

```bash
npm --prefix frontend run dev
```

Все проверки кода и тесты — ruff, mypy, pyright, TypeScript, pytest и Vitest:

```bash
make check
```

Production-сборка frontend с проверкой типов:

```bash
npm --prefix frontend run build
```

Backend-тесты используют подменённый клиент Keitaro и изолированную SQLite БД,
не изменяя живой трекер. Конкурентные интеграционные тесты запускаются с
`TEST_DATABASE_URL` на PostgreSQL (в CI — автоматически); каждый тест создаёт
и удаляет отдельную схему. Frontend-тесты проверяют доли, HTTP-клиент и поведение
компонентов/hooks. Production использует PostgreSQL и миграции Alembic.

### Миграции и эксплуатация

Создание миграции после изменения ORM-моделей:

```bash
(cd backend && uv run alembic revision --autogenerate -m "описание изменений")
```

Повторное применение миграций внутри работающего Compose-стека:

```bash
make migrate
```

Другие команды запуска, пересборки, логов и резервного копирования перечислены
в [Makefile](Makefile). Остановка стека сохраняет PostgreSQL volume:

```bash
docker compose down
```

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
│   │   ├── config.py            # Конфигурация и нормализация KEITARO_BASE_URL
│   │   ├── database.py          # Подключение SQLAlchemy и запись логов
│   │   ├── keitaro.py           # Асинхронный клиент Keitaro Admin API
│   │   ├── main.py              # Приложение FastAPI, lifespan-мониторинг и CORS
│   │   ├── models.py            # ORM-модели OperationLog, StreamOfferSnapshot, CampaignTemplate
│   │   ├── monitor.py           # Фоновый и ручной Health-мониторинг (Webhook / Telegram)
│   │   ├── profiles.py          # Профили трекеров Keitaro (X-Keitaro-Profile)
│   │   ├── schemas/             # Контракты по областям: кампании, потоки, справочники, bulk, история
│   │   └── services/            # Доменные операции; bulk_ops/ — отдельные массовые сценарии
│   ├── tests/
│   │   ├── unit/                # Unit-тесты конфига и клиента Keitaro
│   │   └── api/                 # API-тесты с подменённым клиентом Keitaro
│   ├── Dockerfile
│   ├── pyproject.toml
│   └── uv.lock                 # Зафиксированные версии зависимостей (uv sync --frozen)
├── frontend/
│   ├── public/favicon.svg
│   ├── src/
│   │   ├── api/                 # client.ts — фасад; HTTP, runtime-контекст и методы по областям
│   │   ├── components/          # CampaignCreator, CampaignEditor, OperationLogs, ThemeSwitcher, Logo
│   │   ├── styles/              # global.css — порядок подключения; правила по разделам
│   │   ├── types/               # TypeScript-контракты по областям API
│   │   └── utils/               # weights.ts, weights.test.ts
│   ├── Dockerfile
│   ├── nginx.conf
│   └── package.json
├── scripts/record_demo.py       # Скрипт записи демо-ролика через Playwright
├── .env.example
└── docker-compose.yml
```

## Границы модулей

| Область | Организация |
| --- | --- |
| Backend-контракты | [schemas](backend/app/schemas/) группирует модели по предметным областям; публичные импорты сохранены через фасад |
| Массовые операции | [bulk_ops](backend/app/services/bulk_ops/) разделяет создание/клонирование, офферы, статусы, домены, очистку, потоки и экспорт; preview/apply одной операции находятся рядом |
| Роутеры кампаний | CRUD, health и редактор потоков зарегистрированы отдельно с сохранением URL и OpenAPI |
| Frontend API | [api](frontend/src/api/) разделяет HTTP/ошибки, контекст оператора/профиля и методы предметных областей |
| Справочники | [references](frontend/src/components/references/) отделяет загрузку деталей от панелей и таблиц |
| Создание и редактор | Шаблоны кампаний, CRUD потоков, пресеты сплита, горячие клавиши и таблица долей имеют самостоятельные компоненты/hooks |
| Стили | [global.css](frontend/src/styles/global.css) задаёт порядок импортов. Разделение сохраняет исходный каскад CSS |

Компоненты страниц собирают пользовательские сценарии из предметных компонентов и hooks.
Публичные фасады API и схем отделяют внешние импорты от внутренней структуры модулей.

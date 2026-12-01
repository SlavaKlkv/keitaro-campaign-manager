#!/bin/sh
set -eu

# Применяем миграции базы данных перед запуском приложения
alembic upgrade head

exec "$@"

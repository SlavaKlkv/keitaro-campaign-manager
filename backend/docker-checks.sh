#!/bin/sh
# Полный набор проверок backend внутри TEST-образа.
# Переменная CHECK_MODE: all (по умолчанию) | lint | test | types
set -eu

MODE="${CHECK_MODE:-all}"

run_lint() {
  ruff check app tests alembic
  ruff format --check app tests alembic
  # scripts монтируется в /scripts при запуске через compose.test
  if [ -d /scripts ]; then
    ruff check /scripts
    ruff format --check /scripts
  fi
}

run_types() {
  mypy app tests alembic
  if [ -d /scripts ]; then
    mypy --explicit-package-bases /scripts
  fi
  pyright
}

run_tests() {
  pytest --cov=app --cov-report=term-missing
}

case "$MODE" in
  lint)
    run_lint
    ;;
  types)
    run_types
    ;;
  test)
    run_tests
    ;;
  all)
    run_lint
    run_types
    run_tests
    ;;
  *)
    echo "Неизвестный CHECK_MODE=$MODE (ожидается: all|lint|types|test)" >&2
    exit 1
    ;;
esac

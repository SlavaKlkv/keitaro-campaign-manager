#!/bin/sh
# Проверки frontend внутри TEST-образа.
# CHECK_MODE: all (по умолчанию) | test | types | build
set -eu

MODE="${CHECK_MODE:-all}"

run_types() {
  npx tsc --noEmit
}

run_tests() {
  npm test
}

run_build() {
  npm run build
}

case "$MODE" in
  types)
    run_types
    ;;
  test)
    run_tests
    ;;
  build)
    run_build
    ;;
  all)
    run_types
    run_tests
    run_build
    ;;
  *)
    echo "Неизвестный CHECK_MODE=$MODE (ожидается: all|types|test|build)" >&2
    exit 1
    ;;
esac

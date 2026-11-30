/** Единые английские подписи статусов (как в API / журнале). */

/** Состояние сущности Keitaro: active / disabled / archived / … */
export function entityStateLabel(state?: string | null): string {
  return state?.trim() || "unknown";
}

/** Результат операции: success / error / … */
export function operationStatusLabel(status?: string | null): string {
  return status?.trim() || "unknown";
}

/** Health-сводка: ok / warning / error (+ число issues). */
export function healthStatusLabel(
  status: string,
  issuesCount = 0,
): string {
  if (status === "ok" || issuesCount <= 0) return status;
  return `${status} · ${issuesCount}`;
}

/** Синхронизация шаблона с кампанией. */
export function syncStatusLabel(inSync: boolean): string {
  return inSync ? "in sync" : "diverged";
}

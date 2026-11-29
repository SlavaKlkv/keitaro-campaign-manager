/** Индикатор здоровья backend: отдельно API и PostgreSQL в одной компактной плашке. */

export type HealthSnapshot = {
  status: string;
  database: string;
  demo_mode?: boolean;
};

type DotKind = "ok" | "err" | "warn" | "pending" | "unknown";

type HealthBadgeProps = {
  health: HealthSnapshot | null;
  unreachable: boolean;
};

function apiDot(health: HealthSnapshot | null, unreachable: boolean): DotKind {
  if (unreachable) return "err";
  if (!health) return "pending";
  return "ok";
}

function dbDot(health: HealthSnapshot | null, unreachable: boolean): DotKind {
  if (unreachable) return "unknown";
  if (!health) return "pending";
  return health.database === "ok" ? "ok" : "warn";
}

function formatDbLabel(database: string): string {
  if (database === "ok") return "ok";
  if (database === "unavailable") return "недоступна";
  return database;
}

function buildStatusLabel(
  health: HealthSnapshot | null,
  unreachable: boolean
): string {
  if (unreachable) {
    return "API недоступен · БД: неизвестно";
  }
  if (!health) {
    return "Проверка API и БД…";
  }
  return `API: ${health.status} · БД: ${formatDbLabel(health.database)}`;
}

/** Компактный бейдж шапки: две точки статуса (API и БД) с точным title/aria. */
export function HealthBadge({ health, unreachable }: HealthBadgeProps) {
  const label = buildStatusLabel(health, unreachable);
  const api = apiDot(health, unreachable);
  const db = dbDot(health, unreachable);

  return (
    <div
      className="health-badge"
      role="status"
      aria-live="polite"
      aria-label={label}
      title={label}
    >
      <span className="health-part">
        <span className={`health-dot ${api}`} aria-hidden="true" />
        <span>API</span>
      </span>
      <span className="health-sep" aria-hidden="true">
        ·
      </span>
      <span className="health-part">
        <span className={`health-dot ${db}`} aria-hidden="true" />
        <span>БД</span>
      </span>
    </div>
  );
}

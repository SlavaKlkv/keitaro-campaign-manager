import { ApiError, humanizeValidationMsg } from "./errors";
import { buildRuntimeHeaders, unauthorizedHandler } from "./runtime";

function formatDetailMessage(detail: unknown): string | null {
  if (typeof detail === "string") {
    return humanizeValidationMsg(detail);
  }
  if (Array.isArray(detail)) {
    return detail
      .map((item: { msg?: string }) =>
        item.msg ? humanizeValidationMsg(item.msg) : JSON.stringify(item),
      )
      .join("; ");
  }
  if (detail && typeof detail === "object") {
    const detailObj = detail as { message?: string };
    return detailObj.message
      ? humanizeValidationMsg(detailObj.message)
      : JSON.stringify(detail);
  }
  return null;
}

/** In-flight GET дедуп: одинаковые запросы шарят один Promise, не размножают upstream. */
const inflightJsonGets = new Map<string, Promise<unknown>>();

function requestMethod(init?: RequestInit): string {
  return (init?.method ?? "GET").toUpperCase();
}

function inflightKey(url: string, init?: RequestInit): string {
  const headers = {
    ...buildRuntimeHeaders(),
    ...(init?.headers as Record<string, string> | undefined),
  };
  const actor = headers["X-Actor"] ?? "";
  const profile = headers["X-Keitaro-Profile"] ?? "";
  const auth = headers.Authorization ?? "";
  return `${requestMethod(init)} ${url}::${actor}::${profile}::${auth}`;
}

export async function rawFetch(
  url: string,
  init?: RequestInit,
): Promise<Response> {
  const response = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...buildRuntimeHeaders(),
      ...(init?.headers ?? {}),
    },
  });

  if (response.status === 401) {
    unauthorizedHandler?.();
  }

  if (!response.ok) {
    let message = `Ошибка запроса (${response.status})`;
    let code: string | undefined;
    let requestId: string | undefined =
      response.headers?.get("X-Request-ID") ?? undefined;
    try {
      const data = await response.json();
      if (typeof data?.code === "string") {
        code = data.code;
      }
      if (typeof data?.request_id === "string") {
        requestId = data.request_id;
      }
      const fromDetail = formatDetailMessage(data?.detail);
      if (fromDetail) {
        message = fromDetail;
      }
    } catch {
      /* Оставляем сообщение по умолчанию */
    }
    throw new ApiError(message, response.status, code, requestId);
  }

  return response;
}

async function requestJsonOnce<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await rawFetch(url, init);
  return response.json() as Promise<T>;
}

export async function requestJson<T>(
  url: string,
  init?: RequestInit,
): Promise<T> {
  if (requestMethod(init) !== "GET") {
    return requestJsonOnce<T>(url, init);
  }

  const key = inflightKey(url, init);
  const existing = inflightJsonGets.get(key);
  if (existing) {
    return existing as Promise<T>;
  }

  const pending = requestJsonOnce<T>(url, init).finally(() => {
    if (inflightJsonGets.get(key) === pending) {
      inflightJsonGets.delete(key);
    }
  });
  inflightJsonGets.set(key, pending);
  return pending;
}

export async function triggerDownload(
  url: string,
  filename: string,
): Promise<void> {
  const response = await rawFetch(url, { method: "GET" });
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(objectUrl);
}

export type HealthResponse = {
  status: string;
  database: string;
  demo_mode?: boolean;
};

export async function fetchHealth(): Promise<HealthResponse> {
  let response: Response;
  try {
    response = await fetch("/health", {
      headers: {
        "Content-Type": "application/json",
        ...buildRuntimeHeaders(),
      },
    });
  } catch {
    throw new ApiError("API недоступен", 0);
  }

  if (response.status === 401) {
    unauthorizedHandler?.();
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  const health =
    payload &&
    typeof payload === "object" &&
    typeof (payload as HealthResponse).status === "string" &&
    typeof (payload as HealthResponse).database === "string"
      ? (payload as HealthResponse)
      : null;

  if (health && (response.ok || response.status === 503)) {
    return health;
  }

  let message = `Ошибка запроса (${response.status})`;
  let code: string | undefined;
  let requestId: string | undefined =
    response.headers?.get("X-Request-ID") ?? undefined;
  if (payload && typeof payload === "object") {
    const data = payload as {
      code?: string;
      request_id?: string;
      detail?: unknown;
    };
    if (typeof data.code === "string") code = data.code;
    if (typeof data.request_id === "string") requestId = data.request_id;
    const fromDetail = formatDetailMessage(data.detail);
    if (fromDetail) {
      message = fromDetail;
    }
  }
  throw new ApiError(message, response.status, code, requestId);
}

/** Версия относится к загруженному черновику, а не к глобальному кэшу. */
export function conditionalHeaders(
  revision?: string | null,
): Record<string, string> {
  return revision ? { "If-Match": `"${revision}"` } : {};
}

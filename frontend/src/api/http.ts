import { ApiError } from "./errors";
import { buildRuntimeHeaders, unauthorizedHandler } from "./runtime";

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
      if (typeof data?.detail === "string") {
        message = data.detail;
      } else if (Array.isArray(data?.detail)) {
        message = data.detail
          .map((item: { msg?: string }) => item.msg || JSON.stringify(item))
          .join("; ");
      } else if (data?.detail && typeof data.detail === "object") {
        message = data.detail.message || JSON.stringify(data.detail);
      }
    } catch {
      /* Оставляем сообщение по умолчанию */
    }
    throw new ApiError(message, response.status, code, requestId);
  }

  return response;
}

export async function requestJson<T>(
  url: string,
  init?: RequestInit,
): Promise<T> {
  const response = await rawFetch(url, init);
  return response.json() as Promise<T>;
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
    if (typeof data.detail === "string") {
      message = data.detail;
    } else if (Array.isArray(data.detail)) {
      message = data.detail
        .map((item: { msg?: string }) => item.msg || JSON.stringify(item))
        .join("; ");
    } else if (data.detail && typeof data.detail === "object") {
      const detailObj = data.detail as { message?: string };
      message = detailObj.message || JSON.stringify(data.detail);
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

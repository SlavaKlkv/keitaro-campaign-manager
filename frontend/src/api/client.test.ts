import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ApiError,
  api,
  clearBasicAuthCredentials,
  getStoredActor,
  getStoredProfile,
  setBasicAuthCredentials,
  setStoredActor,
  setStoredProfile,
  setUnauthorizedHandler,
} from "./client";

function makeStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
  };
}

describe("api client runtime headers and error handling", () => {
  beforeEach(() => {
    vi.stubGlobal("window", {
      localStorage: makeStorage(),
      sessionStorage: makeStorage(),
    });
    setUnauthorizedHandler(null);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("передаёт X-Actor, X-Keitaro-Profile и Basic Auth заголовки и очищает их", async () => {
    setStoredActor("  alice  ");
    setStoredProfile("  prod  ");
    setBasicAuthCredentials("admin", "secret:123");

    expect(getStoredActor()).toBe("alice");
    expect(getStoredProfile()).toBe("prod");

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ status: "ok", database: "ok" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await api.getHealth();
    expect(res).toEqual({ status: "ok", database: "ok" });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers["X-Actor"]).toBe("alice");
    expect(headers["X-Keitaro-Profile"]).toBe("prod");
    expect(headers.Authorization).toBe(`Basic ${btoa("admin:secret:123")}`);

    setStoredActor("");
    setStoredProfile("   ");
    clearBasicAuthCredentials();
    expect(getStoredActor()).toBe("");
    expect(getStoredProfile()).toBe("");
  });

  it("принимает 503 /health как degraded без ApiError", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: "degraded",
          database: "unavailable",
          demo_mode: false,
        }),
        {
          status: 503,
          headers: { "Content-Type": "application/json" },
        },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await api.getHealth();
    expect(res).toEqual({
      status: "degraded",
      database: "unavailable",
      demo_mode: false,
    });
  });

  it("вызывает unauthorizedHandler на 401 и парсит разные форматы detail в ApiError", async () => {
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);

    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              detail: "Требуется вход",
              code: "unauthorized",
              request_id: "req-401",
            }),
            {
              status: 401,
              headers: { "X-Request-ID": "req-401" },
            },
          ),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              detail: [
                { msg: "Value error, Целевой домен должен отличаться от исходного" },
                { loc: ["body"] },
              ],
              code: "validation_error",
              request_id: "req-422",
            }),
            { status: 422 },
          ),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              detail: { message: "Внешняя ошибка" },
              code: "keitaro_error",
            }),
            { status: 502, headers: { "X-Request-ID": "req-502" } },
          ),
        )
        .mockResolvedValueOnce(new Response("not-json", { status: 500 })),
    );

    await expect(api.getHealth()).rejects.toEqual(
      expect.objectContaining<Partial<ApiError>>({
        status: 401,
        message: "Требуется вход",
        code: "unauthorized",
        requestId: "req-401",
      }),
    );
    expect(onUnauthorized).toHaveBeenCalledTimes(1);

    await expect(api.getMeta(true)).rejects.toMatchObject({
      status: 422,
      message:
        'Целевой домен должен отличаться от исходного; {"loc":["body"]}',
      code: "validation_error",
      requestId: "req-422",
    });

    await expect(api.listCampaigns(10, 0)).rejects.toMatchObject({
      status: 502,
      message: "Внешняя ошибка",
      code: "keitaro_error",
      requestId: "req-502",
    });

    await expect(api.getCampaignsHealth()).rejects.toMatchObject({
      status: 500,
      message: "Ошибка запроса (500)",
      code: undefined,
    });
  });

  it("дедуплицирует параллельные одинаковые GET через один fetch", async () => {
    let resolveFetch: ((value: Response) => void) | undefined;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const first = api.getMeta(false);
    const second = api.getMeta(false);
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolveFetch?.(
      new Response(
        JSON.stringify({
          domains: [],
          groups: [],
          traffic_sources: [],
          offers: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const [a, b] = await Promise.all([first, second]);
    expect(a).toEqual(b);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

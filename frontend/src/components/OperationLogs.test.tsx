// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { OperationLogs } from "./OperationLogs";

vi.mock("../api/client", () => ({
  api: {
    listLogs: vi.fn(),
    exportLogs: vi.fn(),
  },
  ApiError: class ApiError extends Error {
    constructor(message: string) {
      super(message);
      this.name = "ApiError";
    }
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

beforeEach(() => {
  vi.mocked(api.listLogs).mockResolvedValue({ items: [], total: 0 });
});

describe("OperationLogs empty refresh", () => {
  it("показывает empty state и не рендерит таблицу при пустом ответе", async () => {
    render(<OperationLogs />);

    expect(
      await screen.findByText("Записей по текущим фильтрам нет."),
    ).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "ID" })).toBeNull();
  });

  it("при обновлении пустого журнала не вспыхивает таблица с заголовками", async () => {
    let resolveRefresh: (value: { items: []; total: number }) => void = () => {};
    const refreshPromise = new Promise<{ items: []; total: number }>(
      (resolve) => {
        resolveRefresh = resolve;
      },
    );

    vi.mocked(api.listLogs)
      .mockResolvedValueOnce({ items: [], total: 0 })
      .mockImplementationOnce(() => refreshPromise);

    render(<OperationLogs />);

    expect(
      await screen.findByText("Записей по текущим фильтрам нет."),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Обновить" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Загрузка…" })).toBeTruthy();
    });
    expect(screen.getByText("Записей по текущим фильтрам нет.")).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "ID" })).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();

    resolveRefresh({ items: [], total: 0 });

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Обновить" })).toBeTruthy();
    });
    expect(screen.getByText("Записей по текущим фильтрам нет.")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("до первого ответа API не показывает ни таблицу, ни empty state", () => {
    vi.mocked(api.listLogs).mockImplementation(
      () => new Promise(() => undefined),
    );

    render(<OperationLogs />);

    expect(screen.queryByText("Записей по текущим фильтрам нет.")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });
});

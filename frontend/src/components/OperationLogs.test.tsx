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
    listLogActors: vi.fn().mockResolvedValue([]),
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
  it("при пустом журнале без фильтров показывает «Журнал пуст.»", async () => {
    render(<OperationLogs />);

    expect(await screen.findByText("Журнал пуст.")).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "ID" })).toBeNull();
  });

  it("при пустой выдаче с фильтрами показывает сообщение про фильтры", async () => {
    render(<OperationLogs />);
    await screen.findByText("Журнал пуст.");

    fireEvent.change(screen.getByLabelText("Поиск (описание / операция)"), {
      target: { value: "zzz_missing" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Применить" }));

    expect(
      await screen.findByText("Записей по текущим фильтрам нет."),
    ).toBeTruthy();
  });

  it("при обновлении пустого журнала не вспыхивает таблица и не меняет кнопку", async () => {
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

    expect(await screen.findByText("Журнал пуст.")).toBeTruthy();

    const refreshBtn = screen.getByRole("button", { name: "Обновить" });
    const classBefore = refreshBtn.className;
    fireEvent.click(refreshBtn);

    expect(screen.getByRole("button", { name: "Обновить" }).className).toBe(
      classBefore,
    );
    expect(
      (screen.getByRole("button", { name: "Обновить" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    expect(screen.getByText("Журнал пуст.")).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "ID" })).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();

    resolveRefresh({ items: [], total: 0 });

    await waitFor(() => {
      expect(vi.mocked(api.listLogs).mock.calls.length).toBeGreaterThanOrEqual(
        2,
      );
    });
    expect(screen.getByRole("button", { name: "Обновить" }).textContent).toBe(
      "Обновить",
    );
    expect(screen.getByText("Журнал пуст.")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("до первого ответа API не показывает ни таблицу, ни empty state", () => {
    vi.mocked(api.listLogs).mockImplementation(
      () => new Promise(() => undefined),
    );

    render(<OperationLogs />);

    expect(screen.queryByText("Журнал пуст.")).toBeNull();
    expect(
      screen.queryByText("Записей по текущим фильтрам нет."),
    ).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("в фильтре операций показывает человекочитаемые подписи и Autocomplete оператора", async () => {
    render(<OperationLogs />);
    await screen.findByText("Журнал пуст.");

    const opSelect = screen.getByLabelText("Тип операции") as HTMLSelectElement;
    const labels = [...opSelect.options].map((o) => o.textContent);
    expect(labels).toContain("Создать кампанию");
    expect(labels).toContain("Офферы потока");
    expect(labels).not.toContain("campaign.create");

    expect(screen.getByPlaceholderText("Все операторы")).toBeTruthy();
    expect(
      screen.getByPlaceholderText("Часть ID кампании/потока"),
    ).toBeTruthy();
  });
});

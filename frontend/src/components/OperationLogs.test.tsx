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
    listLogOperations: vi
      .fn()
      .mockResolvedValue(["campaign.create", "stream.update"]),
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
  vi.useRealTimers();
});

beforeEach(() => {
  vi.mocked(api.listLogs).mockResolvedValue({ items: [], total: 0 });
  vi.mocked(api.listLogActors).mockResolvedValue([]);
  vi.mocked(api.listLogOperations).mockResolvedValue([
    "campaign.create",
    "stream.update",
  ]);
});

describe("OperationLogs empty refresh", () => {
  it("при пустом журнале без фильтров показывает «Журнал пуст.»", async () => {
    render(<OperationLogs />);

    expect(await screen.findByText("Журнал пуст.")).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "ID" })).toBeNull();
  });

  it("при пустой выдаче с фильтрами сразу показывает сообщение про фильтры", async () => {
    render(<OperationLogs />);
    await screen.findByText("Журнал пуст.");

    fireEvent.change(screen.getByLabelText("Поиск (описание / операция)"), {
      target: { value: "zzz_missing" },
    });

    expect(
      await screen.findByText("Записей по текущим фильтрам нет.", undefined, {
        timeout: 1500,
      }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Применить" })).toBeNull();
  });

  it("смена типа операции сразу запрашивает журнал без кнопки «Применить»", async () => {
    render(<OperationLogs />);
    await screen.findByText("Журнал пуст.");
    vi.mocked(api.listLogs).mockClear();

    fireEvent.change(screen.getByLabelText("Тип операции"), {
      target: { value: "stream.update" },
    });

    await waitFor(() => {
      expect(api.listLogs).toHaveBeenCalled();
    });
    const lastCall = vi.mocked(api.listLogs).mock.calls.at(-1)?.[0];
    expect(lastCall).toMatchObject({ operation: "stream.update" });
    expect(screen.queryByRole("button", { name: "Применить" })).toBeNull();
  });

  it("при обновлении без изменений не вспыхивает таблица и пишет «Обновлений нет»", async () => {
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

    expect(await screen.findByText("Обновлений нет")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Обновить" }).textContent).toBe(
      "Обновить",
    );
    expect(screen.getByText("Журнал пуст.")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("при появлении новых записей после обновления пишет «Журнал обновлён.»", async () => {
    const newRow = {
      id: 1,
      created_at: "2026-12-01T08:00:00Z",
      actor: "anonymous",
      operation: "campaign.create",
      resource_type: "campaign",
      resource_id: 10,
      status: "success",
      summary: "Кампания создана",
      details: null,
    };

    vi.mocked(api.listLogs)
      .mockResolvedValueOnce({ items: [], total: 0 })
      .mockResolvedValueOnce({ items: [newRow], total: 1 });

    render(<OperationLogs />);
    expect(await screen.findByText("Журнал пуст.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Обновить" }));

    expect(await screen.findByText("Журнал обновлён.")).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "ID" })).toBeTruthy();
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

  it("в фильтре операций показывает типы из журнала и Autocomplete оператора", async () => {
    render(<OperationLogs />);
    await screen.findByText("Журнал пуст.");

    await waitFor(() => {
      const opSelect = screen.getByLabelText(
        "Тип операции",
      ) as HTMLSelectElement;
      const labels = [...opSelect.options].map((o) => o.textContent);
      expect(labels).toContain("Создать кампанию");
      expect(labels).toContain("Обновить поток");
      expect(labels).not.toContain("Создать поток");
      expect(labels).not.toContain("campaign.create");
    });

    expect(screen.getByPlaceholderText("Все операторы")).toBeTruthy();
    expect(
      screen.getByPlaceholderText("Часть ID кампании/потока"),
    ).toBeTruthy();
  });

  it("при смене страницы пагинации поднимает к началу списка", async () => {
    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoView;

    const row = {
      id: 1,
      created_at: "2026-12-01T08:00:00Z",
      actor: "anonymous",
      operation: "campaign.create",
      resource_type: "campaign",
      resource_id: 10,
      status: "success",
      summary: "Кампания создана",
      details: null,
    };
    vi.mocked(api.listLogs).mockResolvedValue({
      items: [row],
      total: 40,
    });

    render(<OperationLogs />);
    expect(await screen.findByText("Кампания создана")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Страница 2" }));

    expect(scrollIntoView).toHaveBeenCalledWith({
      block: "start",
      behavior: "smooth",
    });
  });
});

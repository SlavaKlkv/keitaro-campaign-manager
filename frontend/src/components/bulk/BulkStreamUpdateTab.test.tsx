// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import type { CampaignSummary } from "../../types";
import { BulkStreamUpdateTab } from "./BulkStreamUpdateTab";

vi.mock("../../api/client", () => ({
  api: {
    previewBulkStreamUpdate: vi.fn().mockResolvedValue({
      versions: { "10": "v1" },
      affected_streams: [
        {
          campaign_id: 10,
          campaign_name: "Camp A",
          stream_id: 100,
          stream_name: "Geo DE",
          schema_name: "redirect",
          old_redirect_url: "https://old.example",
          new_redirect_url: "https://old.example",
          old_countries: ["DE"],
          new_countries: ["DE", "AT"],
          status: "pending",
          error: null,
        },
      ],
    }),
    applyBulkStreamUpdate: vi.fn().mockResolvedValue({
      total: 1,
      succeeded: 1,
      failed: 0,
      results: [],
    }),
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const campaigns: CampaignSummary[] = [
  {
    id: 10,
    name: "Camp A",
    group: "QA",
    state: "active",
    domain_id: 1,
    keitaro_url: null,
  },
];

describe("BulkStreamUpdateTab", () => {
  it("не показывает «Применить» до предпросмотра с затронутыми потоками", () => {
    render(<BulkStreamUpdateTab campaigns={campaigns} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Обновить Camp A" }));
    fireEvent.change(screen.getByLabelText("Добавить GEO (через запятую)"), {
      target: { value: "AT" },
    });
    expect(
      screen.queryByRole("button", { name: /Применить изменения/ }),
    ).toBeNull();
    expect(
      (
        screen.getByRole("button", {
          name: "Предпросмотр",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });

  it("выбирает кампанию кликом по строке", () => {
    render(<BulkStreamUpdateTab campaigns={campaigns} />);
    const checkbox = screen.getByRole("checkbox", {
      name: "Обновить Camp A",
    }) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    fireEvent.click(screen.getByText(/#10 · Camp A/));
    expect(checkbox.checked).toBe(true);
    fireEvent.click(screen.getByText(/#10 · Camp A/));
    expect(checkbox.checked).toBe(false);
  });

  it("применяет изменения только после предпросмотра", async () => {
    render(<BulkStreamUpdateTab campaigns={campaigns} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Обновить Camp A" }));
    fireEvent.change(screen.getByLabelText("Добавить GEO (через запятую)"), {
      target: { value: "AT" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Предпросмотр" }));

    const applyBtn = await screen.findByRole("button", {
      name: /Применить изменения \(1 пот\.\)/,
    });
    fireEvent.click(applyBtn);

    await waitFor(() =>
      expect(api.applyBulkStreamUpdate).toHaveBeenCalledWith({
        expected_versions: { "10": "v1" },
        campaign_ids: [10],
        redirect_url: null,
        add_countries: ["AT"],
        remove_countries: [],
      }),
    );
    expect((await screen.findByRole("status")).textContent).toContain(
      "Обновлено потоков: 1 из 1 (ошибок: 0).",
    );
  });

  it("предупреждает о взаимной отмене GEO в добавить/удалить", () => {
    render(<BulkStreamUpdateTab campaigns={campaigns} />);
    fireEvent.change(screen.getByLabelText("Добавить GEO (через запятую)"), {
      target: { value: "ru" },
    });
    fireEvent.change(screen.getByLabelText("Удалить GEO (через запятую)"), {
      target: { value: "RU, BY" },
    });
    expect(screen.getByRole("status").textContent).toContain(
      "взаимно отменяются: RU",
    );
  });

  it("пустой предпросмотр объясняет отсутствие изменений", async () => {
    vi.mocked(api.previewBulkStreamUpdate).mockResolvedValueOnce({
      versions: {},
      affected_streams: [],
    });
    render(<BulkStreamUpdateTab campaigns={campaigns} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Обновить Camp A" }));
    fireEvent.change(screen.getByLabelText("Добавить GEO (через запятую)"), {
      target: { value: "ru" },
    });
    fireEvent.change(screen.getByLabelText("Удалить GEO (через запятую)"), {
      target: { value: "RU, BY" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Предпросмотр" }));
    expect(
      await screen.findByText(/Нет потоков с итоговым изменением/),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: /Применить изменения/ }),
    ).toBeNull();
  });
});

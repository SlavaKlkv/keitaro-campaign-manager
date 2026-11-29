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
import type { MetaResponse } from "../../types";
import { BulkCleanupTab } from "./BulkCleanupTab";

vi.mock("../../api/client", () => ({
  api: {
    previewBulkCleanup: vi.fn().mockResolvedValue({
      prefix: "test_",
      versions: { "5": "v1" },
      matched_campaigns: [
        {
          campaign_id: 5,
          campaign_name: "test_ivanov_camp",
          group: "QA",
          state: "active",
        },
      ],
    }),
    applyBulkCleanup: vi.fn().mockResolvedValue({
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
  vi.unstubAllGlobals();
});

const meta: MetaResponse = {
  offers: [],
  domains: [],
  groups: [],
  traffic_sources: [],
  keitaro_base_url: "",
  defaults: { domain_id: null, group_id: null, traffic_source_id: null },
  campaign_name_prefix: "test_",
};

describe("BulkCleanupTab", () => {
  it("находит кампании и удаляет выбранные после подтверждения", async () => {
    vi.stubGlobal(
      "confirm",
      vi.fn(() => true),
    );
    const onReload = vi.fn().mockResolvedValue(undefined);
    render(<BulkCleanupTab meta={meta} onReloadCampaigns={onReload} />);

    fireEvent.click(screen.getByRole("button", { name: "Найти по префиксу" }));
    await screen.findByRole("checkbox", {
      name: "Удалить test_ivanov_camp",
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Удалить выбранные \(1\)/ }),
    );

    await waitFor(() =>
      expect(api.applyBulkCleanup).toHaveBeenCalledWith("test_", [5], {
        "5": "v1",
      }),
    );
    expect(onReload).toHaveBeenCalledOnce();
    expect((await screen.findByRole("status")).textContent).toContain(
      "Удалено кампаний: 1 из 1 (ошибок: 0).",
    );
  });

  it("отмена confirm не вызывает удаление", async () => {
    vi.stubGlobal(
      "confirm",
      vi.fn(() => false),
    );
    render(
      <BulkCleanupTab meta={meta} onReloadCampaigns={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Найти по префиксу" }));
    await screen.findByRole("button", { name: /Удалить выбранные/ });
    fireEvent.click(
      screen.getByRole("button", { name: /Удалить выбранные \(1\)/ }),
    );
    expect(api.applyBulkCleanup).not.toHaveBeenCalled();
  });

  it("смена префикса скрывает устаревший список на удаление", async () => {
    render(
      <BulkCleanupTab meta={meta} onReloadCampaigns={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Найти по префиксу" }));
    await screen.findByRole("button", { name: /Удалить выбранные/ });
    fireEvent.change(screen.getByLabelText("Префикс имени кампаний"), {
      target: { value: "demo_" },
    });
    expect(
      screen.queryByRole("button", { name: /Удалить выбранные/ }),
    ).toBeNull();
  });
});

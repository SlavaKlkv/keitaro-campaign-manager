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
import { BulkDomainSwapTab } from "./BulkDomainSwapTab";

vi.mock("../../api/client", () => ({
  api: {
    previewBulkDomainSwap: vi.fn().mockResolvedValue({
      versions: { "10": "v1" },
      affected_campaigns: [
        {
          campaign_id: 10,
          campaign_name: "Camp A",
          old_domain_name: "old.example",
          new_domain_name: "new.example",
        },
      ],
    }),
    applyBulkDomainSwap: vi.fn().mockResolvedValue({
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

const meta: MetaResponse = {
  offers: [],
  domains: [
    { id: 1, name: "old.example" },
    { id: 2, name: "new.example" },
  ],
  groups: [],
  traffic_sources: [],
  keitaro_base_url: "",
  defaults: { domain_id: null, group_id: null, traffic_source_id: null },
};

describe("BulkDomainSwapTab", () => {
  it("применяет смену домена и перезагружает кампании", async () => {
    const onReload = vi.fn().mockResolvedValue(undefined);
    render(<BulkDomainSwapTab meta={meta} onReloadCampaigns={onReload} />);

    fireEvent.click(screen.getByRole("button", { name: "Предпросмотр" }));
    const applyBtn = await screen.findByRole("button", {
      name: /Заменить домен/,
    });
    fireEvent.click(applyBtn);

    await waitFor(() =>
      expect(api.applyBulkDomainSwap).toHaveBeenCalledWith({
        expected_versions: { "10": "v1" },
        source_domain_id: 1,
        target_domain_id: 2,
      }),
    );
    expect(onReload).toHaveBeenCalledOnce();
    expect((await screen.findByRole("status")).textContent).toContain(
      "Домен заменён у 1 из 1 кампаний (ошибок: 0).",
    );
  });

  it("смена исходного домена скрывает устаревший предпросмотр", async () => {
    render(
      <BulkDomainSwapTab meta={meta} onReloadCampaigns={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Предпросмотр" }));
    await screen.findByRole("button", { name: /Заменить домен/ });
    fireEvent.focus(screen.getByLabelText("Исходный домен"));
    fireEvent.click(screen.getByRole("option", { name: /#2/ }));
    expect(screen.queryByRole("button", { name: /Заменить домен/ })).toBeNull();
    expect(api.applyBulkDomainSwap).not.toHaveBeenCalled();
  });
});

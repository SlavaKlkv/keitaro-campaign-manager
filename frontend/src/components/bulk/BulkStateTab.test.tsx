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
import type { CampaignSummary, MetaResponse } from "../../types";
import { BulkStateTab } from "./BulkStateTab";

vi.mock("../../api/client", () => ({
  api: {
    bulkUpdateCampaignState: vi.fn().mockResolvedValue({
      action: "disable",
      total: 1,
      succeeded: 1,
      failed: 0,
      results: [],
    }),
  },
}));

vi.mock("./useCampaignVersions", () => ({
  useCampaignVersions: () => ({
    versions: { "1": "rev-1" },
    loading: false,
    error: null,
    reload: vi.fn(),
  }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const meta: MetaResponse = {
  offers: [],
  domains: [],
  groups: [{ id: 20, name: "QA" }],
  traffic_sources: [],
  keitaro_base_url: "",
  defaults: { domain_id: null, group_id: null, traffic_source_id: null },
};

const campaigns: CampaignSummary[] = [
  { id: 1, name: "Camp A", group_id: 20, keitaro_url: null },
  { id: 2, name: "Camp B", group_id: 20, keitaro_url: null },
];

describe("BulkStateTab", () => {
  it("ставит выбранные кампании на паузу и перезагружает список", async () => {
    const onReload = vi.fn().mockResolvedValue(undefined);
    render(
      <BulkStateTab
        meta={meta}
        campaigns={campaigns}
        campaignsHealth={{}}
        onReloadCampaigns={onReload}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Выбрать все/ }));
    fireEvent.click(screen.getByRole("button", { name: /На паузу/ }));
    await waitFor(() =>
      expect(api.bulkUpdateCampaignState).toHaveBeenCalledWith(
        [1, 2],
        "disable",
        { "1": "rev-1" },
      ),
    );
    expect(onReload).toHaveBeenCalledOnce();
  });

  it("на первой загрузке не показывает пустой thead", () => {
    render(
      <BulkStateTab
        meta={meta}
        campaigns={[]}
        campaignsLoading
        campaignsHealth={{}}
        onReloadCampaigns={vi.fn()}
      />,
    );
    expect(screen.getByText("Загрузка кампаний…")).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "Кампания" })).toBeNull();
  });

  it("после загрузки пустого списка показывает empty-state без таблицы", () => {
    render(
      <BulkStateTab
        meta={meta}
        campaigns={[]}
        campaignsLoading={false}
        campaignsHealth={{}}
        onReloadCampaigns={vi.fn()}
      />,
    );
    expect(screen.getByText("Список кампаний пуст.")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });
});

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
import { BulkOfferReplaceTab } from "./BulkOfferReplaceTab";

vi.mock("../../api/client", () => ({
  api: {
    previewBulkOfferReplace: vi.fn().mockResolvedValue({
      affected_streams: [
        {
          campaign_id: 1,
          campaign_name: "Camp",
          stream_id: 1,
          stream_name: "Flow",
          before: [],
          after: [],
          diff: [
            {
              offer_id: 1,
              name: "A",
              before_share: 100,
              after_share: 0,
            },
          ],
        },
      ],
      skipped_streams: [],
      versions: { "1": "v1" },
    }),
    applyBulkOfferReplace: vi.fn().mockResolvedValue({
      source_offer_id: 1,
      target_offer_id: 2,
      total_streams: 2,
      succeeded: 1,
      failed: 1,
      results: [],
      skipped_streams: [],
    }),
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const meta: MetaResponse = {
  offers: [
    { id: 1, name: "A", country: [] },
    { id: 2, name: "B", country: [] },
    { id: 3, name: "C", country: [] },
  ],
  domains: [],
  groups: [],
  traffic_sources: [],
  keitaro_base_url: "",
  defaults: { domain_id: null, group_id: null, traffic_source_id: null },
};

describe("BulkOfferReplaceTab", () => {
  it("изменение параметров скрывает применение старого предпросмотра", async () => {
    render(
      <BulkOfferReplaceTab
        meta={meta}
        sourceOfferId="1"
        onSourceOfferIdChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Предпросмотр" }));
    await screen.findByRole("button", { name: /Применить/ });
    fireEvent.focus(screen.getByLabelText("Целевой оффер"));
    fireEvent.click(screen.getByRole("option", { name: /#3/ }));
    expect(screen.queryByRole("button", { name: /Применить/ })).toBeNull();
    expect(api.applyBulkOfferReplace).not.toHaveBeenCalled();
  });

  it("применяет предпросмотр и показывает частичный результат", async () => {
    render(
      <BulkOfferReplaceTab
        meta={meta}
        sourceOfferId="1"
        onSourceOfferIdChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Предпросмотр" }));
    const applyBtn = await screen.findByRole("button", { name: /Применить/ });
    fireEvent.click(applyBtn);
    await waitFor(() =>
      expect(api.applyBulkOfferReplace).toHaveBeenCalledWith({
        expected_versions: { "1": "v1" },
        source_offer_id: 1,
        target_offer_id: 2,
      }),
    );
    expect((await screen.findByRole("status")).textContent).toContain(
      "Применено потоков: 1 из 2 (ошибок: 1)",
    );
    expect(screen.queryByRole("button", { name: /Применить/ })).toBeNull();
  });

  it("показывает ошибку предпросмотра и не вызывает apply", async () => {
    vi.mocked(api.previewBulkOfferReplace).mockRejectedValueOnce(
      new Error("Сервер недоступен"),
    );
    render(
      <BulkOfferReplaceTab
        meta={meta}
        sourceOfferId="1"
        onSourceOfferIdChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Предпросмотр" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Сервер недоступен",
    );
    expect(api.applyBulkOfferReplace).not.toHaveBeenCalled();
  });
});

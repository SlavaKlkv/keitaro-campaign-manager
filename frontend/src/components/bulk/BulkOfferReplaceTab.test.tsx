// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import type { MetaResponse } from "../../types";
import { BulkOfferReplaceTab } from "./BulkOfferReplaceTab";
vi.mock("../../api/client", () => ({
  api: {
    previewBulkOfferReplace: vi
      .fn()
      .mockResolvedValue({
        affected_streams: [
          { campaign_id: 1, stream_id: 1, before: [], after: [], diff: [] },
        ],
        skipped_streams: [],
      }),
    applyBulkOfferReplace: vi.fn(),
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
  fireEvent.change(screen.getByLabelText("Целевой оффер"), {
    target: { value: "3" },
  });
  expect(screen.queryByRole("button", { name: /Применить/ })).toBeNull();
  expect(api.applyBulkOfferReplace).not.toHaveBeenCalled();
});

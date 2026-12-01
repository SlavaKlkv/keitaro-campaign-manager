// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import type { CampaignStreamsResponse } from "../../types";
import { useCampaignWorkspace } from "./useCampaignWorkspace";
vi.mock("../../api/client", () => ({
  api: {
    listCampaigns: vi.fn().mockResolvedValue([
      { id: 1, name: "A" },
      { id: 2, name: "B" },
    ]),
    getCampaignsHealth: vi.fn().mockResolvedValue({}),
    getCampaignStreams: vi.fn(),
  },
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
it("поздний ответ предыдущей кампании не заменяет выбранную кампанию", async () => {
  let resolveFirst!: (value: CampaignStreamsResponse) => void;
  const first = new Promise<CampaignStreamsResponse>((resolve) => {
    resolveFirst = resolve;
  });
  vi.mocked(api.getCampaignStreams).mockImplementation((id) =>
    id === 1
      ? first
      : Promise.resolve({
          campaign: { id: 2, name: "B", keitaro_url: null },
          streams: [],
        }),
  );
  const init = vi.fn();
  const { result } = renderHook(() =>
    useCampaignWorkspace({
      initialCampaignId: 1,
      initStreamStatesFromData: init,
      confirm: async () => true,
    }),
  );
  await waitFor(() => expect(api.getCampaignStreams).toHaveBeenCalledWith(1));
  await act(async () => {
    await result.current.confirmSelectCampaign(2, false, false);
  });
  await waitFor(() => expect(result.current.streamsData?.campaign.id).toBe(2));
  await act(async () => {
    resolveFirst({
      campaign: { id: 1, name: "A", keitaro_url: null },
      streams: [],
    });
  });
  expect(result.current.streamsData?.campaign.id).toBe(2);
  expect(init).toHaveBeenCalledTimes(1);
});

it("смена identity init/fetch не сбрасывает success при том же campaignId", async () => {
  vi.mocked(api.getCampaignStreams).mockResolvedValue({
    campaign: { id: 1, name: "A", keitaro_url: null },
    streams: [],
  });
  let init = vi.fn();
  const { result, rerender } = renderHook(
    ({ initFn }) =>
      useCampaignWorkspace({
        initialCampaignId: 1,
        initStreamStatesFromData: initFn,
        confirm: async () => true,
      }),
    { initialProps: { initFn: init } },
  );
  await waitFor(() => expect(api.getCampaignStreams).toHaveBeenCalled());

  await act(async () => {
    result.current.setCampaignActionSuccess("Поток #3 обновлён");
  });
  expect(result.current.campaignActionSuccess).toBe("Поток #3 обновлён");

  init = vi.fn();
  rerender({ initFn: init });
  await waitFor(() =>
    expect(vi.mocked(api.getCampaignStreams).mock.calls.length).toBeGreaterThan(
      1,
    ),
  );

  expect(result.current.campaignActionSuccess).toBe("Поток #3 обновлён");
  // preserveDrafts=true: init вызывается со вторым аргументом true
  expect(init).toHaveBeenCalledWith(
    expect.objectContaining({ campaign: expect.objectContaining({ id: 1 }) }),
    true,
  );
});

// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import type { CampaignStreamsResponse, PendingRollback } from "../../types";
import { useStreamDrafts } from "./useStreamDrafts";

vi.mock("../../api/client", () => ({
  api: {
    listTemplates: vi.fn().mockResolvedValue([]),
    updateStreamOffers: vi.fn().mockResolvedValue({ updated: true }),
  },
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const data: CampaignStreamsResponse = {
  revision: "loaded-version",
  campaign: { id: 1, name: "Test", keitaro_url: null },
  streams: [1, 2].map((id) => ({
    id,
    campaign_id: 1,
    name: `Stream ${id}`,
    type: "regular",
    schema: "landings",
    filters: [],
    offers: [
      { offer_id: 10, name: "A", share: 50, state: "active", country: [] },
      { offer_id: 20, name: "B", share: 50, state: "active", country: [] },
    ],
  })),
};
function renderDrafts(pending: PendingRollback | null = null) {
  const onClear = vi.fn();
  const hook = renderHook(
    (current: PendingRollback | null) =>
      useStreamDrafts({
        selectedCampaignId: 1,
        streamsData: data,
        meta: null,
        pendingRollback: current,
        onClearPendingRollback: onClear,
        fetchStreamsFromKt: vi.fn().mockResolvedValue(undefined),
        setCampaignActionError: vi.fn(),
        setCampaignActionSuccess: vi.fn(),
        prompt: async () => null,
      }),
    { initialProps: pending },
  );
  return { ...hook, onClear };
}
function setup() {
  const fetchStreams = vi.fn().mockResolvedValue(undefined);
  const hook = renderHook(() =>
    useStreamDrafts({
      selectedCampaignId: 1,
      streamsData: data,
      meta: null,
      fetchStreamsFromKt: fetchStreams,
      setCampaignActionError: vi.fn(),
      setCampaignActionSuccess: vi.fn(),
      prompt: async () => null,
    }),
  );
  act(() => hook.result.current.initStreamStatesFromData(data));
  return hook;
}
describe("сохранность черновиков", () => {
  it("сохранение метаданных не обновляет версию уже устаревшего черновика", async () => {
    const { result } = setup();
    act(() => result.current.handleShareChange(1, 10, "60"));
    act(() =>
      result.current.acceptWrittenRevision("own-meta", "another-operator"),
    );
    await act(async () => {
      await result.current.handlePushToKt(1);
    });
    expect(api.updateStreamOffers).toHaveBeenLastCalledWith(
      1,
      1,
      expect.any(Array),
      "loaded-version",
    );
  });
  it("фоновая загрузка сохраняет исходную версию грязного черновика", async () => {
    const { result } = setup();
    act(() => result.current.handleShareChange(1, 10, "60"));
    act(() =>
      result.current.initStreamStatesFromData(
        { ...data, revision: "another-operator" },
        true,
      ),
    );
    await act(async () => {
      await result.current.handlePushToKt(1);
    });
    expect(api.updateStreamOffers).toHaveBeenLastCalledWith(
      1,
      1,
      expect.any(Array),
      "loaded-version",
    );
  });
  it("собственная успешная запись обновляет версию соседнего черновика", async () => {
    vi.mocked(api.updateStreamOffers).mockResolvedValueOnce({
      updated: true,
      stream_id: 1,
      campaign_id: 1,
      offers: [],
      revision: "own-write",
    });
    const { result } = setup();
    act(() => {
      result.current.handleShareChange(1, 10, "60");
      result.current.handleShareChange(2, 10, "70");
    });
    await act(async () => {
      await result.current.handlePushToKt(1);
    });
    await act(async () => {
      await result.current.handlePushToKt(2);
    });
    expect(api.updateStreamOffers).toHaveBeenLastCalledWith(
      1,
      2,
      expect.any(Array),
      "own-write",
    );
  });
  it("фоновое обновление после PUSH сохраняет изменения соседнего потока", async () => {
    const { result } = setup();
    act(() => {
      result.current.handleShareChange(1, 10, "60");
      result.current.handleShareChange(2, 10, "70");
    });
    await act(async () => {
      await result.current.handlePushToKt(1);
    });
    act(() => result.current.initStreamStatesFromData(data, true));
    expect(result.current.streamStates[2].draft.map((o) => o.share)).toEqual([
      70, 30,
    ]);
    expect(result.current.anyDirty).toBe(true);
  });
  it("фоновый refetch после PUSH сохраняет success-баннер", async () => {
    const { result } = setup();
    act(() => result.current.handleShareChange(1, 10, "60"));
    await act(async () => {
      await result.current.handlePushToKt(1);
    });
    expect(result.current.streamStates[1].pushSuccess).toBe(
      "Изменения сохранены в Keitaro",
    );
    act(() => result.current.initStreamStatesFromData(data, true));
    expect(result.current.streamStates[1].pushSuccess).toBe(
      "Изменения сохранены в Keitaro",
    );
  });
  it("явный FETCH сбрасывает success-баннер", async () => {
    const { result } = setup();
    act(() => result.current.handleShareChange(1, 10, "60"));
    await act(async () => {
      await result.current.handlePushToKt(1);
    });
    act(() => result.current.initStreamStatesFromData(data));
    expect(result.current.streamStates[1].pushSuccess).toBeNull();
  });
  it("явный FETCH сбрасывает черновик к серверным значениям", () => {
    const { result } = setup();
    act(() => result.current.handleShareChange(2, 10, "70"));
    act(() => result.current.initStreamStatesFromData(data));
    expect(result.current.streamStates[2].draft.map((o) => o.share)).toEqual([
      50, 50,
    ]);
    expect(result.current.anyDirty).toBe(false);
  });
  it("ошибка PUSH оставляет введённые доли и сообщает об ошибке", async () => {
    vi.mocked(api.updateStreamOffers).mockRejectedValueOnce(
      new Error("Network error"),
    );
    const { result } = setup();
    act(() => result.current.handleShareChange(1, 10, "60"));
    await act(async () => {
      await result.current.handlePushToKt(1);
    });
    await waitFor(() =>
      expect(result.current.streamStates[1].pushError).toBe("Network error"),
    );
    expect(result.current.streamStates[1].draft.map((o) => o.share)).toEqual([
      60, 40,
    ]);
    expect(result.current.anyDirty).toBe(true);
  });
  it("CANCEL откатывает доли к baseline и снимает dirty", () => {
    const { result } = setup();
    act(() => result.current.handleShareChange(1, 10, "60"));
    expect(result.current.anyDirty).toBe(true);
    act(() => result.current.handleCancelDraft(1));
    expect(result.current.streamStates[1].draft.map((o) => o.share)).toEqual([
      50, 50,
    ]);
    expect(result.current.anyDirty).toBe(false);
  });
  it("ввод поверх нуля нормализует ведущие нули («09» → 9)", () => {
    const { result } = setup();
    act(() => result.current.handleShareChange(1, 10, "0"));
    act(() => result.current.handleShareChange(1, 10, "09"));
    expect(result.current.streamStates[1].draft.map((o) => o.share)).toEqual([
      9, 91,
    ]);
  });
  it("снимок, совпадающий с потоком, не просит PUSH TO KT", async () => {
    const sameAsLive: PendingRollback = {
      logId: 191,
      campaignId: 1,
      streamId: 1,
      label: "стало",
      offers: [
        { offer_id: 10, name: "A", share: 50, state: "active" },
        { offer_id: 20, name: "B", share: 50, state: "active" },
      ],
    };
    const { result, rerender, onClear } = renderDrafts();
    act(() => result.current.initStreamStatesFromData(data));
    rerender(sameAsLive);
    await waitFor(() =>
      expect(result.current.streamStates[1].rollbackNotice).toMatch(
        /Отправлять изменения не нужно/,
      ),
    );
    expect(result.current.streamStates[1].rollbackNotice).not.toMatch(
      /PUSH TO KT/,
    );
    expect(result.current.anyDirty).toBe(false);
    expect(onClear).toHaveBeenCalled();
  });
  it("снимок, отличный от потока, просит проверить и отправить", async () => {
    const changed: PendingRollback = {
      logId: 191,
      campaignId: 1,
      streamId: 1,
      label: "было",
      offers: [
        { offer_id: 10, name: "A", share: 80, state: "active" },
        { offer_id: 20, name: "B", share: 20, state: "active" },
      ],
    };
    const { result, rerender } = renderDrafts();
    act(() => result.current.initStreamStatesFromData(data));
    rerender(changed);
    await waitFor(() =>
      expect(result.current.streamStates[1].rollbackNotice).toMatch(
        /PUSH TO KT/,
      ),
    );
    expect(result.current.anyDirty).toBe(true);
  });
  it("правка после совпавшего снимка снимает баннер «отправлять не нужно»", async () => {
    const sameAsLive: PendingRollback = {
      logId: 191,
      campaignId: 1,
      streamId: 1,
      label: "стало",
      offers: [
        { offer_id: 10, name: "A", share: 50, state: "active" },
        { offer_id: 20, name: "B", share: 50, state: "active" },
      ],
    };
    const { result, rerender } = renderDrafts();
    act(() => result.current.initStreamStatesFromData(data));
    rerender(sameAsLive);
    await waitFor(() =>
      expect(result.current.streamStates[1].rollbackNotice).toBeTruthy(),
    );
    act(() => result.current.handleShareChange(1, 10, "60"));
    expect(result.current.streamStates[1].rollbackNotice).toBeNull();
    expect(result.current.anyDirty).toBe(true);
  });
  it("закрывает выпадающий список добавления оффера", () => {
    const { result } = setup();
    act(() => result.current.setAddQueryFocus(1));
    expect(result.current.streamStates[1].addDropdownOpen).toBe(true);
    act(() => result.current.setAddDropdownClose(1));
    expect(result.current.streamStates[1].addDropdownOpen).toBe(false);
  });
});

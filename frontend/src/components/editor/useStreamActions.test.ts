// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import type { StreamInfo } from "../../types";
import { useStreamActions } from "./useStreamActions";

vi.mock("../../api/client", () => ({
  api: {
    enableStream: vi.fn().mockResolvedValue({
      state: "active",
      revision: "rev-3",
    }),
    disableStream: vi.fn().mockResolvedValue({
      state: "disabled",
      revision: "rev-4",
    }),
    updateStream: vi.fn().mockResolvedValue({
      campaign_revision: "rev-5",
      updated: true,
    }),
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const stream: StreamInfo = {
  id: 3,
  campaign_id: 1,
  name: "Geo DE",
  type: "regular",
  schema: "action",
  state: "active",
  filters: [{ name: "country", payload: ["DE"] }],
  offers: [],
  action_payload: "https://google.com",
};

function setup() {
  const setStreamsData = vi.fn();
  const fetchStreamsFromKt = vi.fn().mockResolvedValue(undefined);
  const setCampaignActionError = vi.fn();
  const setCampaignActionSuccess = vi.fn();
  const onWrittenRevision = vi.fn();
  const hook = renderHook(() =>
    useStreamActions({
      onWrittenRevision,
      revision: "rev-1",
      selectedCampaignId: 1,
      setStreamsData,
      fetchStreamsFromKt,
      setCampaignActionError,
      setCampaignActionSuccess,
    }),
  );
  return {
    hook,
    setStreamsData,
    fetchStreamsFromKt,
    setCampaignActionError,
    setCampaignActionSuccess,
    onWrittenRevision,
  };
}

describe("useStreamActions", () => {
  it("переключает статус потока и обновляет локальное состояние", async () => {
    const { hook, setStreamsData, onWrittenRevision } = setup();
    await act(async () => {
      await hook.result.current.handleToggleStreamState(stream);
    });
    expect(api.disableStream).toHaveBeenCalledWith(3, "rev-1");
    expect(onWrittenRevision).toHaveBeenCalledWith("rev-4", "rev-1");
    expect(setStreamsData).toHaveBeenCalledOnce();
  });

  it("сохраняет правки потока и сообщает об успехе", async () => {
    const { hook, setCampaignActionSuccess, fetchStreamsFromKt } = setup();
    act(() => hook.result.current.openStreamEdit(stream));
    act(() => hook.result.current.setEditStreamName("Geo FR"));
    act(() => hook.result.current.setEditStreamGeos("FR"));
    await act(async () => {
      await hook.result.current.handleSaveStreamEdit(stream);
    });
    await waitFor(() =>
      expect(api.updateStream).toHaveBeenCalledWith(
        3,
        expect.objectContaining({
          name: "Geo FR",
          country_codes: ["FR"],
        }),
        "rev-1",
      ),
    );
    expect(fetchStreamsFromKt).toHaveBeenCalledWith(1);
    expect(setCampaignActionSuccess).toHaveBeenCalledWith("Поток #3 обновлён");
    const successOrder = setCampaignActionSuccess.mock.invocationCallOrder[0];
    const fetchOrder = fetchStreamsFromKt.mock.invocationCallOrder[0];
    expect(fetchOrder).toBeLessThan(successOrder);
  });

  it("при сохранении без изменений не зовёт API и не показывает тост", async () => {
    const { hook, setCampaignActionSuccess, fetchStreamsFromKt } = setup();
    act(() => hook.result.current.openStreamEdit(stream));
    await act(async () => {
      await hook.result.current.handleSaveStreamEdit(stream);
    });
    expect(api.updateStream).not.toHaveBeenCalled();
    expect(fetchStreamsFromKt).not.toHaveBeenCalled();
    expect(setCampaignActionSuccess).not.toHaveBeenCalled();
    expect(hook.result.current.editingStreamId).toBeNull();
  });

  it("если API вернул updated=false, не показывает тост и не рефетчит", async () => {
    vi.mocked(api.updateStream).mockResolvedValueOnce({
      id: 3,
      campaign_id: 1,
      name: "Geo DE",
      filters: [{ name: "country", payload: ["DE"] }],
      offers: [],
      campaign_revision: "rev-1",
      updated: false,
    });
    const { hook, setCampaignActionSuccess, fetchStreamsFromKt, onWrittenRevision } =
      setup();
    act(() => hook.result.current.openStreamEdit(stream));
    act(() => hook.result.current.setEditStreamName("Geo FR"));
    await act(async () => {
      await hook.result.current.handleSaveStreamEdit(stream);
    });
    expect(api.updateStream).toHaveBeenCalled();
    expect(onWrittenRevision).not.toHaveBeenCalled();
    expect(fetchStreamsFromKt).not.toHaveBeenCalled();
    expect(setCampaignActionSuccess).not.toHaveBeenCalled();
    expect(hook.result.current.editingStreamId).toBeNull();
  });
});

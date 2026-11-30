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
});

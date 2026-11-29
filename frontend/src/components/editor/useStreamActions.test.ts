// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import type { MetaResponse, StreamInfo } from "../../types";
import { useStreamActions } from "./useStreamActions";

vi.mock("../../api/client", () => ({
  api: {
    createStream: vi.fn().mockResolvedValue({
      id: 9,
      campaign_revision: "rev-2",
    }),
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
    deleteStream: vi.fn().mockResolvedValue({
      revision: "rev-6",
    }),
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const meta: MetaResponse = {
  offers: [{ id: 11, name: "Offer", country: ["DE"] }],
  domains: [],
  groups: [],
  traffic_sources: [],
  keitaro_base_url: "",
  defaults: { domain_id: null, group_id: null, traffic_source_id: null },
};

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

function setup(confirmImpl: (options: unknown) => Promise<boolean> = async () => true) {
  const setStreamsData = vi.fn();
  const fetchStreamsFromKt = vi.fn().mockResolvedValue(undefined);
  const setCampaignActionError = vi.fn();
  const setCampaignActionSuccess = vi.fn();
  const onWrittenRevision = vi.fn();
  const confirm = vi.fn(confirmImpl);
  const hook = renderHook(() =>
    useStreamActions({
      onWrittenRevision,
      revision: "rev-1",
      meta,
      selectedCampaignId: 1,
      setStreamsData,
      fetchStreamsFromKt,
      setCampaignActionError,
      setCampaignActionSuccess,
      confirm,
    }),
  );
  return {
    hook,
    setStreamsData,
    fetchStreamsFromKt,
    setCampaignActionError,
    setCampaignActionSuccess,
    onWrittenRevision,
    confirm,
  };
}

describe("useStreamActions", () => {
  it("создаёт поток и перечитывает кампанию", async () => {
    const { hook, fetchStreamsFromKt, onWrittenRevision } = setup();
    await act(async () => {
      await hook.result.current.handleCreateStream();
    });
    expect(api.createStream).toHaveBeenCalledWith(
      1,
      expect.objectContaining({
        name: "Geo DE",
        stream_type: "geo_redirect",
        country_codes: ["DE"],
      }),
      "rev-1",
    );
    expect(onWrittenRevision).toHaveBeenCalledWith("rev-2", "rev-1");
    expect(fetchStreamsFromKt).toHaveBeenCalledWith(1);
  });

  it("переключает статус потока и обновляет локальное состояние", async () => {
    const { hook, setStreamsData, onWrittenRevision } = setup();
    await act(async () => {
      await hook.result.current.handleToggleStreamState(stream);
    });
    expect(api.disableStream).toHaveBeenCalledWith(3, "rev-1");
    expect(onWrittenRevision).toHaveBeenCalledWith("rev-4", "rev-1");
    expect(setStreamsData).toHaveBeenCalledOnce();
  });

  it("удаляет поток только после confirm", async () => {
    const { hook, fetchStreamsFromKt, confirm } = setup(async () => true);
    await act(async () => {
      await hook.result.current.handleDeleteStream(stream);
    });
    expect(confirm).toHaveBeenCalledOnce();
    expect(api.deleteStream).toHaveBeenCalledWith(3, "rev-1");
    expect(fetchStreamsFromKt).toHaveBeenCalledWith(1);
  });

  it("отмена confirm не удаляет поток", async () => {
    const { hook } = setup(async () => false);
    await act(async () => {
      await hook.result.current.handleDeleteStream(stream);
    });
    expect(api.deleteStream).not.toHaveBeenCalled();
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
    expect(setCampaignActionSuccess).toHaveBeenCalledWith("Поток #3 обновлён");
    expect(fetchStreamsFromKt).toHaveBeenCalledWith(1);
  });
});

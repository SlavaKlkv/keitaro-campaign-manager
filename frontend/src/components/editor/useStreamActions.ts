import { useState, type Dispatch, type SetStateAction } from "react";
import { api } from "../../api/client";
import type {
  CampaignStreamsResponse,
  StreamInfo,
} from "../../types";

interface Params {
  onWrittenRevision?: (
    revision?: string | null,
    previousRevision?: string | null,
  ) => void;
  revision?: string | null;
  selectedCampaignId: number | null;
  setStreamsData: Dispatch<SetStateAction<CampaignStreamsResponse | null>>;
  fetchStreamsFromKt: (id: number, preserveDrafts?: boolean) => Promise<void>;
  setCampaignActionError: (message: string | null) => void;
  setCampaignActionSuccess: (message: string | null) => void;
}

/** Параметры, порядок и статус потоков выбранной кампании (без create/delete). */
export function useStreamActions({
  onWrittenRevision,
  revision,
  selectedCampaignId,
  setStreamsData,
  fetchStreamsFromKt,
  setCampaignActionError,
  setCampaignActionSuccess,
}: Params) {
  const [editingStreamId, setEditingStreamId] = useState<number | null>(null);
  const [editStreamName, setEditStreamName] = useState("");
  const [editStreamGeos, setEditStreamGeos] = useState("");
  const [editStreamRedirectUrl, setEditStreamRedirectUrl] = useState("");
  const [streamActionBusyId, setStreamActionBusyId] = useState<number | null>(
    null,
  );

  const parseGeoList = (raw: string): string[] =>
    raw
      .split(/[\s,;]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);

  const handleToggleStreamState = async (stream: StreamInfo) => {
    if (!selectedCampaignId) return;
    const isDisabled = stream.state === "disabled";
    setStreamActionBusyId(stream.id);
    setCampaignActionError(null);
    try {
      const res = isDisabled
        ? await api.enableStream(stream.id, revision)
        : await api.disableStream(stream.id, revision);
      onWrittenRevision?.(res.revision, revision);
      setStreamsData((prev) =>
        prev
          ? {
              ...prev,
              revision: res.revision,
              streams: prev.streams.map((s) =>
                s.id === stream.id ? { ...s, state: res.state } : s,
              ),
            }
          : prev,
      );
    } catch (err) {
      setCampaignActionError(
        err instanceof Error
          ? err.message
          : "Не удалось изменить статус потока",
      );
    } finally {
      setStreamActionBusyId(null);
    }
  };

  const openStreamEdit = (stream: StreamInfo) => {
    const countryFilter = stream.filters.find((f) => f.name === "country");
    const geos = Array.isArray(countryFilter?.payload)
      ? countryFilter.payload.map(String).join(", ")
      : "";
    setEditingStreamId(stream.id);
    setEditStreamName(stream.name);
    setEditStreamGeos(geos);
    setEditStreamRedirectUrl(stream.action_payload || "");
  };

  const handleSaveStreamEdit = async (stream: StreamInfo) => {
    if (!selectedCampaignId) return;
    setStreamActionBusyId(stream.id);
    setCampaignActionError(null);
    try {
      const saved = await api.updateStream(
        stream.id,
        {
          name: editStreamName.trim(),
          country_codes: parseGeoList(editStreamGeos),
          redirect_url:
            stream.schema !== "landings" && editStreamRedirectUrl.trim()
              ? editStreamRedirectUrl.trim()
              : undefined,
        },
        revision,
      );
      onWrittenRevision?.(saved.campaign_revision, revision);
      setEditingStreamId(null);
      // Success после refetch: баннер появляется, когда поток уже вернулся в UI,
      // и не сгорает вместе с промежуточным сбросом state на время загрузки.
      await fetchStreamsFromKt(selectedCampaignId);
      setCampaignActionSuccess(`Поток #${stream.id} обновлён`);
    } catch (err) {
      setCampaignActionError(
        err instanceof Error ? err.message : "Не удалось обновить поток",
      );
    } finally {
      setStreamActionBusyId(null);
    }
  };

  return {
    editingStreamId,
    setEditingStreamId,
    editStreamName,
    setEditStreamName,
    editStreamGeos,
    setEditStreamGeos,
    editStreamRedirectUrl,
    setEditStreamRedirectUrl,
    streamActionBusyId,
    handleToggleStreamState,
    openStreamEdit,
    handleSaveStreamEdit,
  };
}

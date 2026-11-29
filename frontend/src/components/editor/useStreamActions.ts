import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { api } from "../../api/client";
import type { ConfirmOptions } from "../../hooks/useConfirmDialog";
import type {
  CampaignStreamsResponse,
  MetaResponse,
  StreamInfo,
} from "../../types";
interface Params {
  onWrittenRevision?: (
    revision?: string | null,
    previousRevision?: string | null,
  ) => void;
  revision?: string | null;
  meta: MetaResponse | null;
  selectedCampaignId: number | null;
  setStreamsData: Dispatch<SetStateAction<CampaignStreamsResponse | null>>;
  fetchStreamsFromKt: (id: number, preserveDrafts?: boolean) => Promise<void>;
  setCampaignActionError: (message: string | null) => void;
  setCampaignActionSuccess: (message: string | null) => void;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
}
/** Создание, параметры, удаление и статус потоков выбранной кампании. */
export function useStreamActions({
  onWrittenRevision,
  revision,
  meta,
  selectedCampaignId,
  setStreamsData,
  fetchStreamsFromKt,
  setCampaignActionError,
  setCampaignActionSuccess,
  confirm,
}: Params) {
  const [addStreamOpen, setAddStreamOpen] = useState(false);
  const [newStreamType, setNewStreamType] = useState<"geo_redirect" | "offers">(
    "geo_redirect",
  );
  const [newStreamName, setNewStreamName] = useState("Geo DE");
  const [newStreamGeos, setNewStreamGeos] = useState("DE");
  const [newStreamRedirectUrl, setNewStreamRedirectUrl] =
    useState("https://google.com");
  const [newStreamOfferId, setNewStreamOfferId] = useState("");
  const [newStreamBusy, setNewStreamBusy] = useState(false);

  const [editingStreamId, setEditingStreamId] = useState<number | null>(null);
  const [editStreamName, setEditStreamName] = useState("");
  const [editStreamGeos, setEditStreamGeos] = useState("");
  const [editStreamRedirectUrl, setEditStreamRedirectUrl] = useState("");
  const [streamActionBusyId, setStreamActionBusyId] = useState<number | null>(
    null,
  );
  useEffect(() => {
    if (!meta || newStreamOfferId || meta.offers.length === 0) return;
    setNewStreamOfferId(String(meta.offers[0].id));
  }, [meta, newStreamOfferId]);

  const parseGeoList = (raw: string): string[] =>
    raw
      .split(/[\s,;]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);

  const handleCreateStream = async () => {
    if (!selectedCampaignId) return;
    setNewStreamBusy(true);
    setCampaignActionError(null);
    setCampaignActionSuccess(null);
    try {
      const geos = parseGeoList(newStreamGeos);
      const saved = await api.createStream(
        selectedCampaignId,
        {
          name: newStreamName.trim(),
          stream_type: newStreamType,
          country_codes: geos,
          redirect_url:
            newStreamType === "geo_redirect"
              ? newStreamRedirectUrl.trim() || undefined
              : undefined,
          offer_id:
            newStreamType === "offers" ? Number(newStreamOfferId) : undefined,
        },
        revision,
      );
      onWrittenRevision?.(saved.campaign_revision, revision);
      setAddStreamOpen(false);
      setCampaignActionSuccess("Новый поток создан");
      void fetchStreamsFromKt(selectedCampaignId);
    } catch (err) {
      setCampaignActionError(
        err instanceof Error ? err.message : "Не удалось создать поток",
      );
    } finally {
      setNewStreamBusy(false);
    }
  };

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
      setCampaignActionSuccess(`Поток #${stream.id} обновлён`);
      void fetchStreamsFromKt(selectedCampaignId);
    } catch (err) {
      setCampaignActionError(
        err instanceof Error ? err.message : "Не удалось обновить поток",
      );
    } finally {
      setStreamActionBusyId(null);
    }
  };

  const handleDeleteStream = async (stream: StreamInfo) => {
    if (!selectedCampaignId) return;
    const ok = await confirm({
      title: "Удалить поток?",
      message: `Удалить поток #${stream.id} «${stream.name}» из Keitaro?`,
      confirmLabel: "Удалить",
      variant: "danger",
    });
    if (!ok) {
      return;
    }
    setStreamActionBusyId(stream.id);
    setCampaignActionError(null);
    try {
      const saved = await api.deleteStream(stream.id, revision);
      onWrittenRevision?.(saved.revision, revision);
      setCampaignActionSuccess(`Поток #${stream.id} удалён`);
      void fetchStreamsFromKt(selectedCampaignId);
    } catch (err) {
      setCampaignActionError(
        err instanceof Error ? err.message : "Не удалось удалить поток",
      );
    } finally {
      setStreamActionBusyId(null);
    }
  };

  return {
    addStreamOpen,
    setAddStreamOpen,
    newStreamType,
    setNewStreamType,
    newStreamName,
    setNewStreamName,
    newStreamGeos,
    setNewStreamGeos,
    newStreamRedirectUrl,
    setNewStreamRedirectUrl,
    newStreamOfferId,
    setNewStreamOfferId,
    newStreamBusy,
    editingStreamId,
    setEditingStreamId,
    editStreamName,
    setEditStreamName,
    editStreamGeos,
    setEditStreamGeos,
    editStreamRedirectUrl,
    setEditStreamRedirectUrl,
    streamActionBusyId,
    handleCreateStream,
    handleToggleStreamState,
    openStreamEdit,
    handleSaveStreamEdit,
    handleDeleteStream,
  };
}

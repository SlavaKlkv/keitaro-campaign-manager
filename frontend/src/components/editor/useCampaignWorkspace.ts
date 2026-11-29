import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../../api/client";
import type {
  CampaignHealthSummary,
  CampaignStreamsResponse,
  CampaignSummary,
  MetaResponse,
  StreamInfo,
} from "../../types";
interface UseCampaignWorkspaceParams {
  meta: MetaResponse | null;
  initialCampaignId: number | null;
  initStreamStatesFromData: (data: CampaignStreamsResponse) => void;
}

/** Список кампаний, выбор, загрузка потоков и CRUD-действия кампании/потоков. */
export function useCampaignWorkspace({
  meta,
  initialCampaignId,
  initStreamStatesFromData,
}: UseCampaignWorkspaceParams) {
  const [campaigns, setCampaigns] = useState<CampaignSummary[]>([]);
  const [campaignsHealth, setCampaignsHealth] = useState<
    Record<string, CampaignHealthSummary>
  >({});
  // true с первого кадра: иначе select мигает «Кампании не найдены»
  // до старта loadCampaigns.
  const [campaignsLoading, setCampaignsLoading] = useState(true);
  const [campaignFilter, setCampaignFilter] = useState("");
  const [selectedCampaignId, setSelectedCampaignId] = useState<number | null>(
    initialCampaignId
  );

  const [streamsData, setStreamsData] = useState<CampaignStreamsResponse | null>(
    null
  );
  const [streamsLoading, setStreamsLoading] = useState(false);
  const [streamsError, setStreamsError] = useState<string | null>(null);
  // По умолчанию скрываем removed: иначе галочка «SHOW ALL» без удалённых
  // офферов выглядит мёртвой, а REMOVE сразу убирает строку из таблицы.
  const [showAllOffers, setShowAllOffers] = useState(false);

  const [campaignBusy, setCampaignBusy] = useState(false);
  const [campaignActionError, setCampaignActionError] = useState<string | null>(
    null
  );
  const [campaignActionSuccess, setCampaignActionSuccess] = useState<
    string | null
  >(null);
  const [editCampaignOpen, setEditCampaignOpen] = useState(false);
  const [editCmpName, setEditCmpName] = useState("");
  const [editCmpDomainId, setEditCmpDomainId] = useState("");
  const [editCmpGroupId, setEditCmpGroupId] = useState("");
  const [editCmpSourceId, setEditCmpSourceId] = useState("");

  const [addStreamOpen, setAddStreamOpen] = useState(false);
  const [newStreamType, setNewStreamType] = useState<"geo_redirect" | "offers">(
    "geo_redirect"
  );
  const [newStreamName, setNewStreamName] = useState("Geo DE");
  const [newStreamGeos, setNewStreamGeos] = useState("DE");
  const [newStreamRedirectUrl, setNewStreamRedirectUrl] = useState(
    "https://google.com"
  );
  const [newStreamOfferId, setNewStreamOfferId] = useState("");
  const [newStreamBusy, setNewStreamBusy] = useState(false);

  const [editingStreamId, setEditingStreamId] = useState<number | null>(null);
  const [editStreamName, setEditStreamName] = useState("");
  const [editStreamGeos, setEditStreamGeos] = useState("");
  const [editStreamRedirectUrl, setEditStreamRedirectUrl] = useState("");
  const [streamActionBusyId, setStreamActionBusyId] = useState<number | null>(
    null
  );
  const [reorderBusy, setReorderBusy] = useState(false);

  const loadCampaigns = useCallback(async () => {
    setCampaignsLoading(true);
    try {
      const [list, healthMap] = await Promise.all([
        api.listCampaigns(),
        api.getCampaignsHealth().catch(() => ({})),
      ]);
      setCampaigns(list);
      setCampaignsHealth(healthMap);
      setSelectedCampaignId((prev) => {
        if (prev && list.some((c) => c.id === prev)) return prev;
        return list.length > 0 ? list[0].id : null;
      });
    } catch (err) {
      setStreamsError(
        err instanceof Error
          ? err.message
          : "Не удалось загрузить список кампаний"
      );
    } finally {
      setCampaignsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCampaigns();
  }, [loadCampaigns]);

  useEffect(() => {
    if (initialCampaignId !== null) {
      setSelectedCampaignId(initialCampaignId);
    }
  }, [initialCampaignId]);

  const fetchStreamsFromKt = useCallback(
    async (campaignId: number) => {
      setStreamsLoading(true);
      setStreamsError(null);
      try {
        const data = await api.getCampaignStreams(campaignId);
        setStreamsData(data);
        if (data.health) {
          setCampaignsHealth((prev) => ({
            ...prev,
            [String(campaignId)]: data.health!,
          }));
        }
        initStreamStatesFromData(data);
      } catch (err) {
        setStreamsError(
          err instanceof Error
            ? err.message
            : "Не удалось загрузить потоки из Keitaro"
        );
      } finally {
        setStreamsLoading(false);
      }
    },
    [initStreamStatesFromData]
  );

  useEffect(() => {
    if (selectedCampaignId !== null) {
      setEditCampaignOpen(false);
      setEditingStreamId(null);
      setCampaignActionError(null);
      setCampaignActionSuccess(null);
      void fetchStreamsFromKt(selectedCampaignId);
    }
  }, [selectedCampaignId, fetchStreamsFromKt]);

  useEffect(() => {
    if (!meta || newStreamOfferId || meta.offers.length === 0) return;
    setNewStreamOfferId(String(meta.offers[0].id));
  }, [meta, newStreamOfferId]);

  useEffect(() => {
    if (!streamsData?.campaign) return;
    const c = streamsData.campaign;
    setEditCmpName(c.name || "");
    setEditCmpDomainId(c.domain_id ? String(c.domain_id) : "");
    setEditCmpGroupId(c.group_id ? String(c.group_id) : "");
    setEditCmpSourceId(
      c.traffic_source_id ? String(c.traffic_source_id) : ""
    );
  }, [streamsData]);

  const filteredCampaigns = useMemo(() => {
    const q = campaignFilter.trim().toLowerCase();
    if (!q) return campaigns;
    return campaigns.filter(
      (c) =>
        String(c.id).includes(q) ||
        c.name.toLowerCase().includes(q) ||
        (c.alias ?? "").toLowerCase().includes(q)
    );
  }, [campaigns, campaignFilter]);

  const parseGeoList = (raw: string): string[] =>
    raw
      .split(/[\s,;]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);

  const handleMoveStream = async (index: number, delta: -1 | 1) => {
    if (!selectedCampaignId || !streamsData) return;
    const targetIndex = index + delta;
    if (targetIndex < 0 || targetIndex >= streamsData.streams.length) return;
    const reordered = [...streamsData.streams];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIndex, 0, moved);
    const streamIds = reordered.map((s) => s.id);

    setReorderBusy(true);
    setCampaignActionError(null);
    setCampaignActionSuccess(null);
    try {
      await api.reorderStreams(selectedCampaignId, streamIds);
      setStreamsData((prev) =>
        prev
          ? {
              ...prev,
              streams: reordered.map((s, idx) => ({
                ...s,
                position: idx + 1,
              })),
            }
          : prev
      );
      setCampaignActionSuccess("Порядок потоков обновлён");
    } catch (err) {
      setCampaignActionError(
        err instanceof Error
          ? err.message
          : "Не удалось изменить порядок потоков"
      );
    } finally {
      setReorderBusy(false);
    }
  };

  const handleToggleCampaignState = async () => {
    if (!streamsData?.campaign) return;
    const cmp = streamsData.campaign;
    const isDisabled = cmp.state === "disabled";
    setCampaignBusy(true);
    setCampaignActionError(null);
    setCampaignActionSuccess(null);
    try {
      const res = isDisabled
        ? await api.enableCampaign(cmp.id)
        : await api.disableCampaign(cmp.id);
      setStreamsData((prev) =>
        prev
          ? { ...prev, campaign: { ...prev.campaign, state: res.state } }
          : prev
      );
      setCampaigns((prev) =>
        prev.map((c) => (c.id === cmp.id ? { ...c, state: res.state } : c))
      );
      setCampaignActionSuccess(
        res.state === "active"
          ? "Кампания включена"
          : "Кампания поставлена на паузу"
      );
    } catch (err) {
      setCampaignActionError(
        err instanceof Error
          ? err.message
          : "Не удалось изменить статус кампании"
      );
    } finally {
      setCampaignBusy(false);
    }
  };

  const handleSaveCampaignMeta = async () => {
    if (!streamsData?.campaign) return;
    setCampaignBusy(true);
    setCampaignActionError(null);
    setCampaignActionSuccess(null);
    try {
      const updated = await api.updateCampaign(streamsData.campaign.id, {
        name: editCmpName.trim(),
        domain_id: editCmpDomainId ? Number(editCmpDomainId) : undefined,
        group_id: editCmpGroupId ? Number(editCmpGroupId) : undefined,
        traffic_source_id: editCmpSourceId
          ? Number(editCmpSourceId)
          : undefined,
      });
      setStreamsData((prev) =>
        prev ? { ...prev, campaign: updated } : prev
      );
      setCampaigns((prev) =>
        prev.map((c) => (c.id === updated.id ? updated : c))
      );
      setEditCampaignOpen(false);
      setCampaignActionSuccess("Параметры кампании обновлены");
    } catch (err) {
      setCampaignActionError(
        err instanceof Error
          ? err.message
          : "Не удалось обновить параметры кампании"
      );
    } finally {
      setCampaignBusy(false);
    }
  };

  const handleDeleteCampaign = async () => {
    if (!streamsData?.campaign) return;
    const cmp = streamsData.campaign;
    if (
      !window.confirm(
        `Удалить кампанию #${cmp.id} «${cmp.name}» вместе со всеми потоками? Архива нет.`
      )
    ) {
      return;
    }
    setCampaignBusy(true);
    setCampaignActionError(null);
    setCampaignActionSuccess(null);
    try {
      await api.deleteCampaign(cmp.id);
      const remaining = campaigns.filter((c) => c.id !== cmp.id);
      setCampaigns(remaining);
      const nextId = remaining[0]?.id ?? null;
      setSelectedCampaignId(nextId);
      if (nextId === null) {
        setStreamsData(null);
      }
      setEditCampaignOpen(false);
      setCampaignActionSuccess(`Кампания #${cmp.id} удалена`);
    } catch (err) {
      setCampaignActionError(
        err instanceof Error ? err.message : "Не удалось удалить кампанию"
      );
    } finally {
      setCampaignBusy(false);
    }
  };

  const handleCreateStream = async () => {
    if (!selectedCampaignId) return;
    setNewStreamBusy(true);
    setCampaignActionError(null);
    setCampaignActionSuccess(null);
    try {
      const geos = parseGeoList(newStreamGeos);
      await api.createStream(selectedCampaignId, {
        name: newStreamName.trim(),
        stream_type: newStreamType,
        country_codes: geos,
        redirect_url:
          newStreamType === "geo_redirect"
            ? newStreamRedirectUrl.trim() || undefined
            : undefined,
        offer_id:
          newStreamType === "offers" ? Number(newStreamOfferId) : undefined,
      });
      setAddStreamOpen(false);
      setCampaignActionSuccess("Новый поток создан");
      void fetchStreamsFromKt(selectedCampaignId);
    } catch (err) {
      setCampaignActionError(
        err instanceof Error ? err.message : "Не удалось создать поток"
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
        ? await api.enableStream(stream.id)
        : await api.disableStream(stream.id);
      setStreamsData((prev) =>
        prev
          ? {
              ...prev,
              streams: prev.streams.map((s) =>
                s.id === stream.id ? { ...s, state: res.state } : s
              ),
            }
          : prev
      );
    } catch (err) {
      setCampaignActionError(
        err instanceof Error ? err.message : "Не удалось изменить статус потока"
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
      await api.updateStream(stream.id, {
        name: editStreamName.trim(),
        country_codes: parseGeoList(editStreamGeos),
        redirect_url:
          stream.schema !== "landings" && editStreamRedirectUrl.trim()
            ? editStreamRedirectUrl.trim()
            : undefined,
      });
      setEditingStreamId(null);
      setCampaignActionSuccess(`Поток #${stream.id} обновлён`);
      void fetchStreamsFromKt(selectedCampaignId);
    } catch (err) {
      setCampaignActionError(
        err instanceof Error ? err.message : "Не удалось обновить поток"
      );
    } finally {
      setStreamActionBusyId(null);
    }
  };

  const handleDeleteStream = async (stream: StreamInfo) => {
    if (!selectedCampaignId) return;
    if (
      !window.confirm(
        `Удалить поток #${stream.id} «${stream.name}» из Keitaro?`
      )
    ) {
      return;
    }
    setStreamActionBusyId(stream.id);
    setCampaignActionError(null);
    try {
      await api.deleteStream(stream.id);
      setCampaignActionSuccess(`Поток #${stream.id} удалён`);
      void fetchStreamsFromKt(selectedCampaignId);
    } catch (err) {
      setCampaignActionError(
        err instanceof Error ? err.message : "Не удалось удалить поток"
      );
    } finally {
      setStreamActionBusyId(null);
    }
  };

  const confirmSelectCampaign = (
    nextId: number | null,
    anyDirty: boolean,
    anyPushing: boolean
  ) => {
    if (anyPushing) return;
    if (
      anyDirty &&
      nextId !== selectedCampaignId &&
      !window.confirm(
        "Есть несохранённые изменения в черновике. Переключить кампанию и потерять черновик?"
      )
    ) {
      return;
    }
    setSelectedCampaignId(nextId);
  };

  const confirmFetchStreams = (anyDirty: boolean) => {
    if (!selectedCampaignId) return;
    if (
      anyDirty &&
      !window.confirm(
        "Есть несохранённые изменения в черновике. Обновить потоки из Keitaro и сбросить черновик?"
      )
    ) {
      return;
    }
    void fetchStreamsFromKt(selectedCampaignId);
  };

  return {
    campaigns,
    campaignsHealth,
    campaignsLoading,
    campaignFilter,
    setCampaignFilter,
    selectedCampaignId,
    setSelectedCampaignId,
    streamsData,
    streamsLoading,
    streamsError,
    showAllOffers,
    setShowAllOffers,
    campaignBusy,
    campaignActionError,
    setCampaignActionError,
    campaignActionSuccess,
    setCampaignActionSuccess,
    editCampaignOpen,
    setEditCampaignOpen,
    editCmpName,
    setEditCmpName,
    editCmpDomainId,
    setEditCmpDomainId,
    editCmpGroupId,
    setEditCmpGroupId,
    editCmpSourceId,
    setEditCmpSourceId,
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
    reorderBusy,
    filteredCampaigns,
    fetchStreamsFromKt,
    handleMoveStream,
    handleToggleCampaignState,
    handleSaveCampaignMeta,
    handleDeleteCampaign,
    handleCreateStream,
    handleToggleStreamState,
    openStreamEdit,
    handleSaveStreamEdit,
    handleDeleteStream,
    confirmSelectCampaign,
    confirmFetchStreams,
    activeHealth: streamsData?.health,
  };
}

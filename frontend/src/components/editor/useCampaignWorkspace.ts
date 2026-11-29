import { useStreamActions } from "./useStreamActions";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../api/client";
import type { ConfirmOptions } from "../../hooks/useConfirmDialog";
import type {
  CampaignHealthSummary,
  CampaignStreamsResponse,
  CampaignSummary,
  MetaResponse,
} from "../../types";
interface UseCampaignWorkspaceParams {
  onWrittenRevision?: (
    revision?: string | null,
    previousRevision?: string | null,
  ) => void;
  meta: MetaResponse | null;
  initialCampaignId: number | null;
  initStreamStatesFromData: (
    data: CampaignStreamsResponse,
    preserveDrafts?: boolean,
  ) => void;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
}

/** Список кампаний, выбор, загрузка потоков и CRUD-действия кампании/потоков. */
export function useCampaignWorkspace({
  onWrittenRevision,
  meta,
  initialCampaignId,
  initStreamStatesFromData,
  confirm,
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
    initialCampaignId,
  );

  const [streamsData, setStreamsData] =
    useState<CampaignStreamsResponse | null>(null);
  const [streamsLoading, setStreamsLoading] = useState(false);
  const [streamsError, setStreamsError] = useState<string | null>(null);
  // По умолчанию скрываем removed: иначе галочка «SHOW ALL» без удалённых
  // офферов выглядит мёртвой, а REMOVE сразу убирает строку из таблицы.
  const [showAllOffers, setShowAllOffers] = useState(false);

  const [campaignBusy, setCampaignBusy] = useState(false);
  const [campaignActionError, setCampaignActionError] = useState<string | null>(
    null,
  );
  const [campaignActionSuccess, setCampaignActionSuccess] = useState<
    string | null
  >(null);
  const [editCampaignOpen, setEditCampaignOpen] = useState(false);
  const [editCmpName, setEditCmpName] = useState("");
  const [editCmpDomainId, setEditCmpDomainId] = useState("");
  const [editCmpGroupId, setEditCmpGroupId] = useState("");
  const [editCmpSourceId, setEditCmpSourceId] = useState("");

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
          : "Не удалось загрузить список кампаний",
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

  const streamsRequest = useRef(0);
  useEffect(
    () => () => {
      streamsRequest.current += 1;
    },
    [],
  );

  const fetchStreamsFromKt = useCallback(
    async (campaignId: number, preserveDrafts = true) => {
      const request = ++streamsRequest.current;
      setStreamsLoading(true);
      setStreamsError(null);
      try {
        const data = await api.getCampaignStreams(campaignId);
        if (request !== streamsRequest.current) return;
        setStreamsData(data);
        if (data.health) {
          setCampaignsHealth((prev) => ({
            ...prev,
            [String(campaignId)]: data.health!,
          }));
        }
        initStreamStatesFromData(data, preserveDrafts);
      } catch (err) {
        if (request !== streamsRequest.current) return;
        setStreamsError(
          err instanceof Error
            ? err.message
            : "Не удалось загрузить потоки из Keitaro",
        );
      } finally {
        if (request === streamsRequest.current) setStreamsLoading(false);
      }
    },
    [initStreamStatesFromData],
  );

  const streamActions = useStreamActions({
    meta,
    selectedCampaignId,
    setStreamsData,
    fetchStreamsFromKt,
    setCampaignActionError,
    setCampaignActionSuccess,
    revision: streamsData?.revision,
    onWrittenRevision,
    confirm,
  });

  useEffect(() => {
    if (selectedCampaignId !== null) {
      setStreamsData(null);
      setEditCampaignOpen(false);
      streamActions.setEditingStreamId(null);
      setCampaignActionError(null);
      setCampaignActionSuccess(null);
      void fetchStreamsFromKt(selectedCampaignId, false);
    }
  }, [selectedCampaignId, fetchStreamsFromKt]);

  useEffect(() => {
    if (!streamsData?.campaign) return;
    const c = streamsData.campaign;
    setEditCmpName(c.name || "");
    setEditCmpDomainId(c.domain_id ? String(c.domain_id) : "");
    setEditCmpGroupId(c.group_id ? String(c.group_id) : "");
    setEditCmpSourceId(c.traffic_source_id ? String(c.traffic_source_id) : "");
  }, [streamsData]);

  const filteredCampaigns = useMemo(() => {
    const q = campaignFilter.trim().toLowerCase();
    if (!q) return campaigns;
    return campaigns.filter(
      (c) =>
        String(c.id).includes(q) ||
        c.name.toLowerCase().includes(q) ||
        (c.alias ?? "").toLowerCase().includes(q),
    );
  }, [campaigns, campaignFilter]);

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
      const saved = await api.reorderStreams(
        selectedCampaignId,
        streamIds,
        streamsData.revision,
      );
      onWrittenRevision?.(saved.revision, streamsData.revision);
      setStreamsData((prev) =>
        prev
          ? {
              ...prev,
              revision: saved.revision,
              streams: reordered.map((s, idx) => ({
                ...s,
                position: idx + 1,
              })),
            }
          : prev,
      );
      setCampaignActionSuccess("Порядок потоков обновлён");
    } catch (err) {
      setCampaignActionError(
        err instanceof Error
          ? err.message
          : "Не удалось изменить порядок потоков",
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
        ? await api.enableCampaign(cmp.id, streamsData.revision)
        : await api.disableCampaign(cmp.id, streamsData.revision);
      onWrittenRevision?.(res.revision, streamsData.revision);
      setStreamsData((prev) =>
        prev
          ? {
              ...prev,
              revision: res.revision,
              campaign: { ...prev.campaign, state: res.state },
            }
          : prev,
      );
      setCampaigns((prev) =>
        prev.map((c) => (c.id === cmp.id ? { ...c, state: res.state } : c)),
      );
      setCampaignActionSuccess(
        res.state === "active"
          ? "Кампания включена"
          : "Кампания поставлена на паузу",
      );
    } catch (err) {
      setCampaignActionError(
        err instanceof Error
          ? err.message
          : "Не удалось изменить статус кампании",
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
      const updated = await api.updateCampaign(
        streamsData.campaign.id,
        {
          name: editCmpName.trim(),
          domain_id: editCmpDomainId ? Number(editCmpDomainId) : undefined,
          group_id: editCmpGroupId ? Number(editCmpGroupId) : undefined,
          traffic_source_id: editCmpSourceId
            ? Number(editCmpSourceId)
            : undefined,
        },
        streamsData.revision,
      );
      onWrittenRevision?.(updated.revision, streamsData.revision);
      setStreamsData((prev) =>
        prev
          ? { ...prev, revision: updated.revision, campaign: updated }
          : prev,
      );
      setCampaigns((prev) =>
        prev.map((c) => (c.id === updated.id ? updated : c)),
      );
      setEditCampaignOpen(false);
      setCampaignActionSuccess("Параметры кампании обновлены");
    } catch (err) {
      setCampaignActionError(
        err instanceof Error
          ? err.message
          : "Не удалось обновить параметры кампании",
      );
    } finally {
      setCampaignBusy(false);
    }
  };

  const handleDeleteCampaign = async () => {
    if (!streamsData?.campaign) return;
    const cmp = streamsData.campaign;
    const ok = await confirm({
      title: "Удалить кампанию?",
      message: `Удалить кампанию #${cmp.id} «${cmp.name}» вместе со всеми потоками? Архива нет.`,
      confirmLabel: "Удалить",
      variant: "danger",
    });
    if (!ok) {
      return;
    }
    setCampaignBusy(true);
    setCampaignActionError(null);
    setCampaignActionSuccess(null);
    try {
      await api.deleteCampaign(cmp.id, streamsData.revision);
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
        err instanceof Error ? err.message : "Не удалось удалить кампанию",
      );
    } finally {
      setCampaignBusy(false);
    }
  };

  const confirmSelectCampaign = async (
    nextId: number | null,
    anyDirty: boolean,
    anyPushing: boolean,
  ) => {
    if (anyPushing) return;
    if (anyDirty && nextId !== selectedCampaignId) {
      const ok = await confirm({
        title: "Несохранённые изменения",
        message:
          "Есть несохранённые изменения в черновике. Переключить кампанию и потерять черновик?",
        confirmLabel: "Переключить",
        cancelLabel: "Остаться",
        variant: "danger",
      });
      if (!ok) return;
    }
    setSelectedCampaignId(nextId);
  };

  const confirmFetchStreams = async (anyDirty: boolean) => {
    if (!selectedCampaignId) return;
    if (anyDirty) {
      const ok = await confirm({
        title: "Сбросить черновик?",
        message:
          "Есть несохранённые изменения в черновике. Обновить потоки из Keitaro и сбросить черновик?",
        confirmLabel: "Обновить и сбросить",
        cancelLabel: "Отмена",
        variant: "danger",
      });
      if (!ok) return;
    }
    void fetchStreamsFromKt(selectedCampaignId, false);
  };

  return {
    ...streamActions,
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
    setStreamsError,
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
    reorderBusy,
    filteredCampaigns,
    fetchStreamsFromKt,
    handleMoveStream,
    handleToggleCampaignState,
    handleSaveCampaignMeta,
    handleDeleteCampaign,
    confirmSelectCampaign,
    confirmFetchStreams,
    activeHealth: streamsData?.health,
  };
}

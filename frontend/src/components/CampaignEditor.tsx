import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api/client";
import type {
  CampaignHealthSummary,
  CampaignStreamsResponse,
  CampaignSummary,
  CampaignTemplateItem,
  MetaResponse,
  OfferItem,
  PendingRollback,
  StreamFilterItem,
  StreamInfo,
} from "../types";
import {
  isStreamDraftDirty,
  recalculateDraftShares,
  type DraftOffer,
} from "../utils/weights";

interface CampaignEditorProps {
  meta: MetaResponse | null;
  initialCampaignId: number | null;
  pendingRollback?: PendingRollback | null;
  onClearPendingRollback?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

interface StreamState {
  baseline: DraftOffer[];
  draft: DraftOffer[];
  validationError: string | null;
  pushing: boolean;
  pushError: string | null;
  pushSuccess: string | null;
  rollbackNotice: string | null;
  addQuery: string;
  selectedToAdd: OfferItem | null;
  addDropdownOpen: boolean;
}

function formatFilters(filters: StreamFilterItem[]): string {
  if (!filters || filters.length === 0) {
    return "filter by None";
  }
  return filters
    .map((f) => {
      const vals = Array.isArray(f.payload)
        ? f.payload.join(", ")
        : f.payload
          ? String(f.payload)
          : "";
      return `${f.name || "filter"} (${f.mode || "accept"}): ${vals || "—"}`;
    })
    .join(" · ");
}

function toDraftOffers(
  stream: StreamInfo,
  previousOffers: DraftOffer[] = []
): DraftOffer[] {
  const serverIds = new Set(stream.offers.map((o) => o.offer_id));
  const current: DraftOffer[] = stream.offers.map((o) => ({
    offer_id: o.offer_id,
    name: o.name || `Offer #${o.offer_id}`,
    share: o.state === "active" ? o.share : 0,
    pinned: false,
    removed: o.state !== "active",
    country: o.country ?? [],
    removedExternally: Boolean(o.removed_externally),
  }));

  // Сохраняем ранее известные офферы в текущей сессии, исчезнувшие из Keitaro, как (removed)
  for (const prev of previousOffers) {
    if (!serverIds.has(prev.offer_id)) {
      current.push({
        ...prev,
        share: 0,
        pinned: false,
        removed: true,
        removedExternally: true,
      });
    }
  }
  return current;
}

/** Редактор существующей кампании: потоки, аудит здоровья, доли и PUSH TO KT. */
export function CampaignEditor({
  meta,
  initialCampaignId,
  pendingRollback = null,
  onClearPendingRollback,
  onDirtyChange,
}: CampaignEditorProps) {
  const [campaigns, setCampaigns] = useState<CampaignSummary[]>([]);
  const [campaignsHealth, setCampaignsHealth] = useState<
    Record<string, CampaignHealthSummary>
  >({});
  const [campaignsLoading, setCampaignsLoading] = useState(false);
  const [campaignFilter, setCampaignFilter] = useState("");
  const [selectedCampaignId, setSelectedCampaignId] = useState<number | null>(
    initialCampaignId
  );

  const [streamsData, setStreamsData] = useState<CampaignStreamsResponse | null>(
    null
  );
  const [streamsLoading, setStreamsLoading] = useState(false);
  const [streamsError, setStreamsError] = useState<string | null>(null);
  const [showAllOffers, setShowAllOffers] = useState(true);

  const [streamStates, setStreamStates] = useState<Record<number, StreamState>>(
    {}
  );

  // Редактирование параметров кампании (PUT /campaigns/{id}) и статус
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

  // Добавление нового потока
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

  // Редактирование потока (название, GEO, URL редиректа)
  const [editingStreamId, setEditingStreamId] = useState<number | null>(null);
  const [editStreamName, setEditStreamName] = useState("");
  const [editStreamGeos, setEditStreamGeos] = useState("");
  const [editStreamRedirectUrl, setEditStreamRedirectUrl] = useState("");
  const [streamActionBusyId, setStreamActionBusyId] = useState<number | null>(
    null
  );
  const [reorderBusy, setReorderBusy] = useState(false);

  // Пресеты сплитов (kind="split")
  const [splitPresets, setSplitPresets] = useState<CampaignTemplateItem[]>([]);
  const [splitPresetBusy, setSplitPresetBusy] = useState(false);

  const loadSplitPresets = useCallback(async () => {
    try {
      const items = await api.listTemplates("split");
      setSplitPresets(items);
    } catch {
      /* Игнорируем ошибку загрузки пресетов, чтобы не блокировать редактор */
    }
  }, []);

  useEffect(() => {
    void loadSplitPresets();
  }, [loadSplitPresets]);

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

  const fetchStreamsFromKt = useCallback(async (campaignId: number) => {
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
      setStreamStates((prev) => {
        const next: Record<number, StreamState> = {};
        for (const stream of data.streams) {
          const prevOffers = prev[stream.id]?.draft ?? [];
          const offers = toDraftOffers(stream, prevOffers);
          next[stream.id] = {
            baseline: offers,
            draft: offers,
            validationError: null,
            pushing: false,
            pushError: null,
            pushSuccess: null,
            rollbackNotice: null,
            addQuery: "",
            selectedToAdd: null,
            addDropdownOpen: false,
          };
        }
        return next;
      });
    } catch (err) {
      setStreamsError(
        err instanceof Error
          ? err.message
          : "Не удалось загрузить потоки из Keitaro"
      );
    } finally {
      setStreamsLoading(false);
    }
  }, []);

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

  // Применяем откат к снимку из журнала в черновик соответствующего потока
  useEffect(() => {
    if (!pendingRollback || !streamsData) return;
    if (streamsData.campaign.id !== pendingRollback.campaignId) return;
    const targetStream = streamsData.streams.find(
      (s) => s.id === pendingRollback.streamId
    );
    if (!targetStream) return;

    setStreamStates((prev) => {
      const st = prev[pendingRollback.streamId];
      if (!st) return prev;

      const snapshotActiveMap = new Map(
        pendingRollback.offers
          .filter((o) => o.state !== "disabled")
          .map((o) => [o.offer_id, o])
      );

      const nextDraft: DraftOffer[] = [];
      const seenIds = new Set<number>();

      for (const item of pendingRollback.offers) {
        seenIds.add(item.offer_id);
        const active = item.state !== "disabled";
        nextDraft.push({
          offer_id: item.offer_id,
          name: item.name || `Offer #${item.offer_id}`,
          share: active ? item.share : 0,
          pinned: false,
          removed: !active,
          country: [],
        });
      }

      for (const baseItem of st.baseline) {
        if (
          !seenIds.has(baseItem.offer_id) &&
          !snapshotActiveMap.has(baseItem.offer_id)
        ) {
          nextDraft.push({
            ...baseItem,
            share: 0,
            pinned: false,
            removed: true,
          });
        }
      }

      const activeSum = nextDraft
        .filter((o) => !o.removed)
        .reduce((acc, o) => acc + o.share, 0);
      const validationError =
        activeSum !== 100
          ? `Сумма долей снимка равна ${activeSum}% вместо 100%. Скорректируйте доли перед PUSH TO KT.`
          : null;

      return {
        ...prev,
        [pendingRollback.streamId]: {
          ...st,
          draft: nextDraft,
          validationError,
          pushError: null,
          pushSuccess: null,
          rollbackNotice: `В черновик загружен снимок из журнала #${pendingRollback.logId} (${pendingRollback.label}). Проверьте изменения и нажмите PUSH TO KT.`,
        },
      };
    });

    onClearPendingRollback?.();
  }, [pendingRollback, streamsData, onClearPendingRollback]);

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

  const anyPushing = useMemo(
    () => Object.values(streamStates).some((s) => s.pushing),
    [streamStates]
  );

  const anyDirty = useMemo(
    () =>
      Object.values(streamStates).some((s) =>
        isStreamDraftDirty(s.draft, s.baseline)
      ),
    [streamStates]
  );

  useEffect(() => {
    onDirtyChange?.(anyDirty);
    return () => onDirtyChange?.(false);
  }, [anyDirty, onDirtyChange]);

  useEffect(() => {
    if (!anyDirty) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [anyDirty]);

  const updateStreamDraft = (
    streamId: number,
    updater: (
      prevDraft: DraftOffer[],
      prevState: StreamState
    ) => {
      offers: DraftOffer[];
      extra?: Partial<StreamState>;
      fixedOfferId?: number;
    }
  ) => {
    setStreamStates((prev) => {
      const current = prev[streamId];
      if (!current || current.pushing) return prev;
      const { offers, extra, fixedOfferId } = updater(current.draft, current);
      const calc = recalculateDraftShares(offers, fixedOfferId);
      return {
        ...prev,
        [streamId]: {
          ...current,
          ...extra,
          draft: calc.offers,
          validationError: calc.error,
          pushError: null,
          pushSuccess: null,
        },
      };
    });
  };

  const handleTogglePin = (streamId: number, offerId: number) => {
    updateStreamDraft(streamId, (draft) => ({
      offers: draft.map((o) =>
        o.offer_id === offerId ? { ...o, pinned: !o.pinned } : o
      ),
    }));
  };

  const handleShareChange = (
    streamId: number,
    offerId: number,
    raw: string
  ) => {
    const parsed =
      raw === "" ? 0 : Math.max(0, Math.min(100, Math.trunc(Number(raw))));
    const nextShare = Number.isNaN(parsed) ? 0 : parsed;
    updateStreamDraft(streamId, (draft) => ({
      offers: draft.map((o) =>
        o.offer_id === offerId ? { ...o, share: nextShare } : o
      ),
      fixedOfferId: offerId,
    }));
  };

  const handleRemoveOffer = (streamId: number, offerId: number) => {
    updateStreamDraft(streamId, (draft) => ({
      offers: draft.map((o) =>
        o.offer_id === offerId
          ? { ...o, removed: true, pinned: false, share: 0 }
          : o
      ),
    }));
  };

  const handleBringBackOffer = (streamId: number, offerId: number) => {
    updateStreamDraft(streamId, (draft) => ({
      offers: draft.map((o) =>
        o.offer_id === offerId
          ? { ...o, removed: false, pinned: false, removedExternally: false }
          : o
      ),
    }));
  };

  const handleAddOffer = (streamId: number) => {
    const st = streamStates[streamId];
    if (!st?.selectedToAdd || st.pushing) return;
    const picked = st.selectedToAdd;
    updateStreamDraft(streamId, (draft) => {
      const existing = draft.find((o) => o.offer_id === picked.id);
      const nextOffers = existing
        ? draft.map((o) =>
            o.offer_id === picked.id
              ? { ...o, removed: false, pinned: false, removedExternally: false }
              : o
          )
        : [
            ...draft,
            {
              offer_id: picked.id,
              name: picked.name,
              share: 0,
              pinned: false,
              removed: false,
              country: picked.country ?? [],
            },
          ];
      return {
        offers: nextOffers,
        extra: {
          addQuery: "",
          selectedToAdd: null,
          addDropdownOpen: false,
        },
      };
    });
  };

  const handleCancelDraft = (streamId: number) => {
    setStreamStates((prev) => {
      const current = prev[streamId];
      if (!current || current.pushing) return prev;
      return {
        ...prev,
        [streamId]: {
          ...current,
          draft: current.baseline,
          validationError: null,
          pushError: null,
          pushSuccess: null,
          rollbackNotice: null,
        },
      };
    });
  };

  const handlePushToKt = async (streamId: number) => {
    if (!selectedCampaignId) return;
    const current = streamStates[streamId];
    if (!current || current.pushing || current.validationError) return;

    const activeOffers = current.draft.filter((o) => !o.removed);
    if (activeOffers.length === 0) return;

    const sentSnapshot = current.draft.map((item) => ({ ...item }));

    setStreamStates((prev) => ({
      ...prev,
      [streamId]: {
        ...prev[streamId],
        pushing: true,
        pushError: null,
        pushSuccess: null,
      },
    }));

    try {
      await api.updateStreamOffers(
        selectedCampaignId,
        streamId,
        activeOffers.map((o) => ({
          offer_id: o.offer_id,
          share: o.share,
        }))
      );
      setStreamStates((prev) => {
        const st = prev[streamId];
        if (!st) return prev;
        return {
          ...prev,
          [streamId]: {
            ...st,
            baseline: sentSnapshot,
            pushing: false,
            rollbackNotice: null,
            pushSuccess: "Изменения сохранены в Keitaro",
          },
        };
      });
      // Обновляем health после сохранения потоков
      void fetchStreamsFromKt(selectedCampaignId);
    } catch (err) {
      setStreamStates((prev) => {
        const st = prev[streamId];
        if (!st) return prev;
        return {
          ...prev,
          [streamId]: {
            ...st,
            pushing: false,
            pushError:
              err instanceof Error
                ? err.message
                : "Ошибка при отправке изменений в Keitaro",
          },
        };
      });
    }
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const isSave =
        (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s";
      if (isSave) {
        const dirtyStream = streamsData?.streams.find((stream) => {
          const st = streamStates[stream.id];
          if (!st || stream.schema !== "landings") return false;
          const activeSum = st.draft
            .filter((o) => !o.removed)
            .reduce((acc, o) => acc + o.share, 0);
          return (
            isStreamDraftDirty(st.draft, st.baseline) &&
            !st.pushing &&
            !st.validationError &&
            activeSum === 100
          );
        });
        if (dirtyStream) {
          event.preventDefault();
          void handlePushToKt(dirtyStream.id);
        }
        return;
      }

      if (event.key === "Escape") {
        const dirtyStreams =
          streamsData?.streams.filter((stream) => {
            const st = streamStates[stream.id];
            return (
              st && !st.pushing && isStreamDraftDirty(st.draft, st.baseline)
            );
          }) ?? [];
        if (dirtyStreams.length > 0) {
          event.preventDefault();
          for (const stream of dirtyStreams) {
            handleCancelDraft(stream.id);
          }
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  });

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

  const handleSaveSplitPreset = async (stream: StreamInfo) => {
    const st = streamStates[stream.id];
    if (!st) return;
    const activeOffers = st.draft.filter((o) => !o.removed && o.share > 0);
    if (activeOffers.length === 0) return;

    const presetName = window.prompt(
      "Название пресета сплита:",
      `${stream.name} (${activeOffers.map((o) => `${o.share}%`).join("/")})`
    );
    if (!presetName || !presetName.trim()) return;

    setSplitPresetBusy(true);
    setCampaignActionError(null);
    try {
      const created = await api.createTemplate({
        name: presetName.trim(),
        kind: "split",
        payload: {
          offers: activeOffers.map((o) => ({
            offer_id: o.offer_id,
            name: o.name,
            share: o.share,
          })),
        },
      });
      setSplitPresets((prev) => [created, ...prev]);
      setCampaignActionSuccess(`Пресет сплита «${created.name}» сохранён`);
    } catch (err) {
      setCampaignActionError(
        err instanceof Error
          ? err.message
          : "Не удалось сохранить пресет сплита"
      );
    } finally {
      setSplitPresetBusy(false);
    }
  };

  const handleApplySplitPreset = (streamId: number, presetIdStr: string) => {
    const preset = splitPresets.find((p) => String(p.id) === presetIdStr);
    if (!preset) return;
    const rawOffers = Array.isArray(preset.payload.offers)
      ? preset.payload.offers
      : [];
    const presetOffers: DraftOffer[] = [];
    for (const item of rawOffers) {
      if (typeof item !== "object" || item === null) continue;
      const obj = item as Record<string, unknown>;
      const oid = Number(obj.offer_id);
      const share = Number(obj.share);
      if (!oid || Number.isNaN(oid) || Number.isNaN(share)) continue;
      const catalogOffer = meta?.offers.find((o) => o.id === oid);
      presetOffers.push({
        offer_id: oid,
        name:
          catalogOffer?.name ??
          (typeof obj.name === "string" ? obj.name : `Offer #${oid}`),
        share,
        pinned: true,
        removed: false,
        country: catalogOffer?.country ?? [],
      });
    }
    if (presetOffers.length === 0) return;

    setStreamStates((prev) => {
      const st = prev[streamId];
      if (!st || st.pushing) return prev;
      const presetIds = new Set(presetOffers.map((o) => o.offer_id));
      const keptRemoved: DraftOffer[] = st.baseline
        .filter((b) => !presetIds.has(b.offer_id))
        .map((b) => ({ ...b, share: 0, pinned: false, removed: true }));
      const nextDraft = [...presetOffers, ...keptRemoved];
      const activeSum = presetOffers.reduce((acc, o) => acc + o.share, 0);
      return {
        ...prev,
        [streamId]: {
          ...st,
          draft: nextDraft,
          validationError:
            activeSum !== 100
              ? `Сумма долей пресета равна ${activeSum}% (нужно 100%)`
              : null,
          pushError: null,
          pushSuccess: null,
          rollbackNotice: `Применён пресет «${preset.name}». Нажмите PUSH TO KT для сохранения.`,
        },
      };
    });
  };

  const activeHealth = streamsData?.health;

  const parseGeoList = (raw: string): string[] =>
    raw
      .split(/[\s,;]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);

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

  return (
    <div className="stack">
      <section className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">Настройка кампании</p>
            <h1 className="page-title">Потоки и офферы</h1>
            <p className="muted-copy">
              Изменяйте состав и доли офферов в черновике с мгновенным
              пересчётом до 100% и отправляйте изменения через{" "}
              <code>PUSH TO KT</code>.
            </p>
          </div>
          <div className="btn-row">
            {streamsData?.campaign && (
              <>
                <span
                  className={`status-badge ${
                    streamsData.campaign.state === "disabled"
                      ? "status-warning"
                      : "status-success"
                  }`}
                >
                  {streamsData.campaign.state === "disabled"
                    ? "Paused"
                    : "Active"}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={campaignBusy || anyPushing}
                  onClick={() => void handleToggleCampaignState()}
                >
                  {streamsData.campaign.state === "disabled"
                    ? "Включить"
                    : "На паузу"}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={campaignBusy}
                  onClick={() => setEditCampaignOpen((v) => !v)}
                >
                  {editCampaignOpen ? "Скрыть параметры" : "Параметры"}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setAddStreamOpen((v) => !v)}
                >
                  + Поток
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={campaignBusy || anyPushing}
                  onClick={() => void handleDeleteCampaign()}
                >
                  Удалить кампанию
                </button>
              </>
            )}
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!selectedCampaignId || streamsLoading || anyPushing}
              onClick={() => {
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
              }}
            >
              {streamsLoading ? "Загрузка…" : "FETCH STREAMS FROM KT"}
            </button>
            {streamsData?.campaign.keitaro_url && (
              <a
                className="btn btn-secondary"
                href={streamsData.campaign.keitaro_url}
                target="_blank"
                rel="noreferrer"
              >
                VIEW IN KT ↗
              </a>
            )}
          </div>
        </div>

        <div className="editor-toolbar">
          <div className="field">
            <label htmlFor="cmp-search">Поиск кампании (ID, имя, алиас)</label>
            <input
              id="cmp-search"
              type="text"
              placeholder="Фильтр списка кампаний…"
              value={campaignFilter}
              onChange={(e) => setCampaignFilter(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="cmp-select">Кампания</label>
            <select
              id="cmp-select"
              disabled={
                campaignsLoading || filteredCampaigns.length === 0 || anyPushing
              }
              value={selectedCampaignId ?? ""}
              onChange={(e) => {
                const nextId = e.target.value ? Number(e.target.value) : null;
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
              }}
            >
              {filteredCampaigns.length === 0 && (
                <option value="">
                  {campaignsLoading
                    ? "Загрузка кампаний…"
                    : "Кампании не найдены"}
                </option>
              )}
              {filteredCampaigns.map((c) => {
                const h = campaignsHealth[String(c.id)];
                const statePrefix = c.state === "disabled" ? "[PAUSED] " : "";
                const prefix =
                  h?.status === "error"
                    ? "[!] "
                    : h?.status === "warning"
                      ? "[~] "
                      : "";
                return (
                  <option key={c.id} value={c.id}>
                    {statePrefix}
                    {prefix}#{c.id} · {c.name} {c.alias ? `(${c.alias})` : ""}
                  </option>
                );
              })}
            </select>
          </div>

          <div className="toolbar-toggle">
            <label className="checkbox-pill">
              <input
                type="checkbox"
                checked={showAllOffers}
                onChange={(e) => setShowAllOffers(e.target.checked)}
              />
              <span>SHOW ALL OFFERS</span>
            </label>
            {activeHealth && (
              <span
                className={`status-badge ${
                  activeHealth.status === "ok"
                    ? "status-success"
                    : activeHealth.status === "warning"
                      ? "status-warning"
                      : "status-danger"
                }`}
              >
                Health:{" "}
                {activeHealth.status === "ok"
                  ? "OK"
                  : `${activeHealth.issues.length} пробл.`}
              </span>
            )}
          </div>
        </div>

        {activeHealth && activeHealth.issues.length > 0 && (
          <div
            className={`alert ${
              activeHealth.status === "error" ? "alert-danger" : "alert-warning"
            }`}
            style={{ marginTop: "0.875rem" }}
            role="status"
          >
            <div>
              <strong>Pre-flight / Health Audit:</strong>
              <ul className="diff-list">
                {activeHealth.issues.map((issue, idx) => (
                  <li key={`${issue.code}-${idx}`} className="diff-item">
                    <span>{issue.message}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {streamsError && (
          <div
            className="alert alert-danger"
            style={{ marginTop: "0.875rem" }}
            role="alert"
          >
            {streamsError}
          </div>
        )}

        {campaignActionError && (
          <div
            className="alert alert-danger"
            style={{ marginTop: "0.875rem" }}
            role="alert"
          >
            {campaignActionError}
          </div>
        )}

        {campaignActionSuccess && (
          <div
            className="alert alert-success"
            style={{ marginTop: "0.875rem" }}
            role="status"
          >
            {campaignActionSuccess}
          </div>
        )}

        {editCampaignOpen && streamsData?.campaign && (
          <div
            className="form-grid"
            style={{
              marginTop: "1rem",
              paddingTop: "1rem",
              borderTop: "1px solid var(--border-subtle)",
            }}
          >
            <div className="field">
              <label htmlFor="edit-cmp-name">Название кампании</label>
              <input
                id="edit-cmp-name"
                type="text"
                value={editCmpName}
                onChange={(e) => setEditCmpName(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="edit-cmp-domain">Домен</label>
              <select
                id="edit-cmp-domain"
                value={editCmpDomainId}
                onChange={(e) => setEditCmpDomainId(e.target.value)}
                disabled={!meta}
              >
                {meta?.domains.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} (#{d.id})
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="edit-cmp-group">Группа</label>
              <select
                id="edit-cmp-group"
                value={editCmpGroupId}
                onChange={(e) => setEditCmpGroupId(e.target.value)}
                disabled={!meta}
              >
                {meta?.groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name} (#{g.id})
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="edit-cmp-source">Источник трафика</label>
              <select
                id="edit-cmp-source"
                value={editCmpSourceId}
                onChange={(e) => setEditCmpSourceId(e.target.value)}
                disabled={!meta}
              >
                {meta?.traffic_sources.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} (#{s.id})
                  </option>
                ))}
              </select>
            </div>
            <div className="btn-row field-span-2">
              <button
                type="button"
                className="btn btn-primary"
                disabled={campaignBusy || !editCmpName.trim()}
                onClick={() => void handleSaveCampaignMeta()}
              >
                {campaignBusy ? "Сохранение…" : "Сохранить параметры"}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setEditCampaignOpen(false)}
              >
                Отмена
              </button>
            </div>
          </div>
        )}

        {addStreamOpen && streamsData?.campaign && (
          <div
            className="form-grid"
            style={{
              marginTop: "1rem",
              paddingTop: "1rem",
              borderTop: "1px solid var(--border-subtle)",
            }}
          >
            <div className="field">
              <label htmlFor="new-stream-type">Тип нового потока</label>
              <select
                id="new-stream-type"
                value={newStreamType}
                onChange={(e) => {
                  const val = e.target.value as "geo_redirect" | "offers";
                  setNewStreamType(val);
                  setNewStreamName(
                    val === "geo_redirect" ? "Geo DE" : "Доп. офферы"
                  );
                }}
              >
                <option value="geo_redirect">Geo-фильтр + редирект</option>
                <option value="offers">Поток с оффером</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="new-stream-name">Название потока</label>
              <input
                id="new-stream-name"
                type="text"
                value={newStreamName}
                onChange={(e) => setNewStreamName(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="new-stream-geos">
                GEO-фильтр (ISO через запятую
                {newStreamType === "offers" ? ", опционально" : ""})
              </label>
              <input
                id="new-stream-geos"
                type="text"
                value={newStreamGeos}
                onChange={(e) => setNewStreamGeos(e.target.value)}
                placeholder="DE, AT"
              />
            </div>
            {newStreamType === "geo_redirect" ? (
              <div className="field">
                <label htmlFor="new-stream-url">URL редиректа</label>
                <input
                  id="new-stream-url"
                  type="url"
                  value={newStreamRedirectUrl}
                  onChange={(e) => setNewStreamRedirectUrl(e.target.value)}
                  placeholder="https://google.com"
                />
              </div>
            ) : (
              <div className="field">
                <label htmlFor="new-stream-offer">Стартовый оффер (100%)</label>
                <select
                  id="new-stream-offer"
                  value={newStreamOfferId}
                  onChange={(e) => setNewStreamOfferId(e.target.value)}
                  disabled={!meta}
                >
                  {meta?.offers.map((o) => (
                    <option key={o.id} value={o.id}>
                      #{o.id} · {o.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="btn-row field-span-2">
              <button
                type="button"
                className="btn btn-primary"
                disabled={newStreamBusy || !newStreamName.trim()}
                onClick={() => void handleCreateStream()}
              >
                {newStreamBusy ? "Создание…" : "Создать поток"}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setAddStreamOpen(false)}
              >
                Отмена
              </button>
            </div>
          </div>
        )}
      </section>

      {streamsData && streamsData.streams.length === 0 && !streamsLoading && (
        <section className="card">
          <p className="muted-copy">У выбранной кампании пока нет потоков.</p>
        </section>
      )}

      {streamsData?.streams.map((stream, streamIdx) => {
        const st = streamStates[stream.id];
        const isLandings = stream.schema === "landings";
        const dirty = st ? isStreamDraftDirty(st.draft, st.baseline) : false;

        const visibleOffers = st
          ? st.draft.filter((o) => showAllOffers || !o.removed)
          : [];
        const activeSum = st
          ? st.draft
              .filter((o) => !o.removed)
              .reduce((acc, o) => acc + o.share, 0)
          : 0;

        const activeOfferIds = new Set(
          st ? st.draft.filter((o) => !o.removed).map((o) => o.offer_id) : []
        );
        const addCandidates = (meta?.offers ?? [])
          .filter((offer) => {
            if (activeOfferIds.has(offer.id)) return false;
            const q = (st?.addQuery ?? "").trim().toLowerCase();
            if (!q) return true;
            return (
              String(offer.id).includes(q) ||
              offer.name.toLowerCase().includes(q)
            );
          })
          .slice(0, 50);

        return (
          <section
            key={stream.id}
            className={`card ${dirty ? "dirty-card" : ""}`}
          >
            <div className="card-head">
              <div>
                <div className="btn-row" style={{ marginBottom: "0.375rem" }}>
                  <span className="status-badge">
                    {stream.type || "stream"} · {stream.schema || "unknown"}
                  </span>
                  <span
                    className={`status-badge ${
                      stream.state === "disabled"
                        ? "status-warning"
                        : "status-success"
                    }`}
                  >
                    {stream.state === "disabled" ? "Paused" : "Active"}
                  </span>
                  <span className="mono-id">stream_id: {stream.id}</span>
                  {dirty && (
                    <span className="status-badge status-warning">
                      Несохранённые изменения
                    </span>
                  )}
                </div>
                <h2 className="stream-title">
                  Stream: {stream.name}
                  {stream.position !== null && stream.position !== undefined
                    ? ` (#${stream.position})`
                    : ""}
                </h2>
                <p className="muted-copy">{formatFilters(stream.filters)}</p>
              </div>

              <div className="btn-row">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  title="Поднять поток выше (position)"
                  disabled={
                    reorderBusy ||
                    streamIdx === 0 ||
                    streamActionBusyId === stream.id
                  }
                  onClick={() => void handleMoveStream(streamIdx, -1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  title="Опустить поток ниже (position)"
                  disabled={
                    reorderBusy ||
                    streamIdx === (streamsData?.streams.length ?? 1) - 1 ||
                    streamActionBusyId === stream.id
                  }
                  onClick={() => void handleMoveStream(streamIdx, 1)}
                >
                  ↓
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={streamActionBusyId === stream.id}
                  onClick={() => void handleToggleStreamState(stream)}
                >
                  {stream.state === "disabled" ? "Включить" : "Пауза"}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={streamActionBusyId === stream.id}
                  onClick={() =>
                    editingStreamId === stream.id
                      ? setEditingStreamId(null)
                      : openStreamEdit(stream)
                  }
                >
                  {editingStreamId === stream.id ? "Скрыть" : "Изменить"}
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  disabled={streamActionBusyId === stream.id}
                  onClick={() => void handleDeleteStream(stream)}
                >
                  Удалить
                </button>
                {isLandings && st && (dirty || st.pushing) && (
                  <>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={
                        Boolean(st.validationError) ||
                        st.pushing ||
                        activeSum !== 100
                      }
                      onClick={() => void handlePushToKt(stream.id)}
                    >
                      {st.pushing ? "Отправка…" : "PUSH TO KT"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={st.pushing}
                      onClick={() => handleCancelDraft(stream.id)}
                    >
                      CANCEL
                    </button>
                  </>
                )}
              </div>
            </div>

            {editingStreamId === stream.id && (
              <div
                className="form-grid"
                style={{
                  marginBottom: "1rem",
                  paddingBottom: "1rem",
                  borderBottom: "1px solid var(--border-subtle)",
                }}
              >
                <div className="field">
                  <label htmlFor={`stream-name-${stream.id}`}>
                    Название потока
                  </label>
                  <input
                    id={`stream-name-${stream.id}`}
                    type="text"
                    value={editStreamName}
                    onChange={(e) => setEditStreamName(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`stream-geos-${stream.id}`}>
                    GEO-фильтр (ISO через запятую, пусто — убрать)
                  </label>
                  <input
                    id={`stream-geos-${stream.id}`}
                    type="text"
                    value={editStreamGeos}
                    onChange={(e) => setEditStreamGeos(e.target.value)}
                    placeholder="DE, AT"
                  />
                </div>
                {!isLandings && (
                  <div className="field field-span-2">
                    <label htmlFor={`stream-url-${stream.id}`}>
                      URL редиректа
                    </label>
                    <input
                      id={`stream-url-${stream.id}`}
                      type="url"
                      value={editStreamRedirectUrl}
                      onChange={(e) => setEditStreamRedirectUrl(e.target.value)}
                    />
                  </div>
                )}
                <div className="btn-row field-span-2">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={
                      streamActionBusyId === stream.id ||
                      !editStreamName.trim()
                    }
                    onClick={() => void handleSaveStreamEdit(stream)}
                  >
                    Сохранить поток
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setEditingStreamId(null)}
                  >
                    Отмена
                  </button>
                </div>
              </div>
            )}

            {!isLandings ? (
              <div className="url-box">
                <span className="muted-copy">
                  Действие ({stream.action_type || "redirect"}):
                </span>
                <code>{stream.action_payload || "—"}</code>
              </div>
            ) : st ? (
              <div className="stack">
                {st.rollbackNotice && (
                  <div className="alert alert-warning" role="status">
                    {st.rollbackNotice}
                  </div>
                )}
                {st.validationError && (
                  <div className="alert alert-danger" role="alert">
                    {st.validationError}
                  </div>
                )}
                {st.pushError && (
                  <div className="alert alert-danger" role="alert">
                    <strong>Ошибка PUSH TO KT:</strong> {st.pushError}.
                    Черновик сохранён.
                  </div>
                )}
                {st.pushSuccess && (
                  <div className="alert alert-success" role="status">
                    {st.pushSuccess}
                  </div>
                )}

                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Offer</th>
                        <th style={{ width: "10.625rem" }}>
                          Share (сумма: {activeSum}%)
                        </th>
                        <th style={{ width: "8.75rem" }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleOffers.length === 0 ? (
                        <tr>
                          <td colSpan={3} className="muted-copy">
                            Нет отображаемых офферов.
                          </td>
                        </tr>
                      ) : (
                        visibleOffers.map((offer) => (
                            <tr
                              key={offer.offer_id}
                              className={offer.removed ? "row-removed" : ""}
                            >
                              <td>
                                <div className="offer-cell">
                                  <span className="mono-id">
                                    #{offer.offer_id}
                                  </span>
                                  <span>{offer.name}</span>
                                  {offer.removed && (
                                    <span className="tag">(removed)</span>
                                  )}
                                  {offer.removed && offer.removedExternally && (
                                    <span className="status-badge status-warning">
                                      удалён в KT
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td>
                                <div className="share-cell">
                                  <input
                                    type="number"
                                    min={0}
                                    max={100}
                                    disabled={offer.removed || st.pushing}
                                    aria-label={`Доля для оффера ${offer.name}`}
                                    className="share-input"
                                    value={offer.share}
                                    onChange={(e) =>
                                      handleShareChange(
                                        stream.id,
                                        offer.offer_id,
                                        e.target.value
                                      )
                                    }
                                  />
                                  <span className="muted-copy">%</span>
                                  <button
                                    type="button"
                                    disabled={offer.removed || st.pushing}
                                    aria-label={
                                      offer.pinned
                                        ? `Открепить долю ${offer.name}`
                                        : `Закрепить долю ${offer.name}`
                                    }
                                    title={
                                      offer.pinned
                                        ? "Доля закреплена (Pin)"
                                        : "Закрепить долю (Pin)"
                                    }
                                    aria-pressed={offer.pinned}
                                    className={`pin-btn ${
                                      offer.pinned ? "pinned" : ""
                                    }`}
                                    onClick={() =>
                                      handleTogglePin(stream.id, offer.offer_id)
                                    }
                                  >
                                    <svg viewBox="0 0 24 24" aria-hidden="true">
                                      <path d="M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
                                    </svg>
                                  </button>
                                </div>
                              </td>
                              <td>
                                {offer.removed ? (
                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-sm"
                                    disabled={st.pushing}
                                    onClick={() =>
                                      handleBringBackOffer(
                                        stream.id,
                                        offer.offer_id
                                      )
                                    }
                                  >
                                    BRING BACK
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    className="btn btn-danger btn-sm"
                                    disabled={st.pushing}
                                    onClick={() =>
                                      handleRemoveOffer(
                                        stream.id,
                                        offer.offer_id
                                      )
                                    }
                                  >
                                    REMOVE
                                  </button>
                                )}
                              </td>
                            </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="add-offer-row">
                  <div className="autocomplete" style={{ flex: 1 }}>
                    <input
                      type="text"
                      className="inline-input"
                      placeholder="Поиск оффера по ID или названию для добавления…"
                      aria-label="Поиск оффера для добавления в поток"
                      disabled={st.pushing}
                      value={st.addQuery}
                      onFocus={() => {
                        if (st.pushing) return;
                        setStreamStates((prev) => ({
                          ...prev,
                          [stream.id]: {
                            ...prev[stream.id],
                            addDropdownOpen: true,
                          },
                        }));
                      }}
                      onChange={(e) => {
                        const val = e.target.value;
                        setStreamStates((prev) => ({
                          ...prev,
                          [stream.id]: {
                            ...prev[stream.id],
                            addQuery: val,
                            selectedToAdd: null,
                            addDropdownOpen: true,
                          },
                        }));
                      }}
                    />
                    {st.addDropdownOpen && !st.pushing && meta && (
                      <ul className="autocomplete-list" role="listbox">
                        {addCandidates.length === 0 ? (
                          <li className="autocomplete-empty">
                            Подходящие офферы не найдены
                          </li>
                        ) : (
                          addCandidates.map((offer) => (
                            <li key={offer.id}>
                              <button
                                type="button"
                                className="autocomplete-item"
                                onClick={() =>
                                  setStreamStates((prev) => ({
                                    ...prev,
                                    [stream.id]: {
                                      ...prev[stream.id],
                                      selectedToAdd: offer,
                                      addQuery: `[${offer.id}] ${offer.name}`,
                                      addDropdownOpen: false,
                                    },
                                  }))
                                }
                              >
                                <span className="mono-id">#{offer.id}</span>
                                <span className="offer-title">
                                  {offer.name}
                                </span>
                              </button>
                            </li>
                          ))
                        )}
                      </ul>
                    )}
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={!st.selectedToAdd || st.pushing}
                    onClick={() => handleAddOffer(stream.id)}
                  >
                    ADD
                  </button>
                </div>

                <div className="btn-row" style={{ flexWrap: "wrap" }}>
                  <select
                    aria-label="Применить пресет сплита"
                    value=""
                    disabled={st.pushing || splitPresets.length === 0}
                    onChange={(e) => {
                      if (e.target.value) {
                        handleApplySplitPreset(stream.id, e.target.value);
                      }
                    }}
                  >
                    <option value="">
                      {splitPresets.length === 0
                        ? "Нет сохранённых пресетов сплита"
                        : "Применить пресет сплита…"}
                    </option>
                    {splitPresets.map((preset) => (
                      <option key={preset.id} value={preset.id}>
                        {preset.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={splitPresetBusy || st.pushing || activeSum !== 100}
                    onClick={() => void handleSaveSplitPreset(stream)}
                  >
                    Сохранить сплит как пресет
                  </button>
                  <span className="muted-copy" style={{ fontSize: "0.78rem" }}>
                    Хоткеи: Cmd/Ctrl+S — PUSH TO KT · Esc — CANCEL
                  </span>
                </div>
              </div>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

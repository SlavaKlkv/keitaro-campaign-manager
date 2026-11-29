import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../api/client";
import type {
  CampaignStreamsResponse,
  CampaignTemplateItem,
  MetaResponse,
  OfferItem,
  PendingRollback,
  StreamInfo,
} from "../../types";
import {
  isStreamDraftDirty,
  recalculateDraftShares,
  type DraftOffer,
} from "../../utils/weights";
import { toDraftOffers, type StreamState } from "./types";

interface UseStreamDraftsParams {
  selectedCampaignId: number | null;
  streamsData: CampaignStreamsResponse | null;
  meta: MetaResponse | null;
  pendingRollback?: PendingRollback | null;
  onClearPendingRollback?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  fetchStreamsFromKt: (campaignId: number) => Promise<void>;
  setCampaignActionError: (msg: string | null) => void;
  setCampaignActionSuccess: (msg: string | null) => void;
}

/** Черновики офферов потоков: доли, pin, PUSH/CANCEL, пресеты и горячие клавиши. */
export function useStreamDrafts({
  selectedCampaignId,
  streamsData,
  meta,
  pendingRollback = null,
  onClearPendingRollback,
  onDirtyChange,
  fetchStreamsFromKt,
  setCampaignActionError,
  setCampaignActionSuccess,
}: UseStreamDraftsParams) {
  const [streamStates, setStreamStates] = useState<Record<number, StreamState>>(
    {}
  );
  const [splitPresets, setSplitPresets] = useState<CampaignTemplateItem[]>([]);
  const [splitPresetBusy, setSplitPresetBusy] = useState(false);

  const initStreamStatesFromData = useCallback(
    (data: CampaignStreamsResponse) => {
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
    },
    []
  );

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

  // beforeunload только в App через onDirtyChange → editorDirty (без дубля слушателя)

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

  // Актуальные значения через ref: слушатель keydown один раз, без перерегистрации на каждый рендер
  const hotkeysRef = useRef({
    streamsData,
    streamStates,
    push: handlePushToKt,
    cancel: handleCancelDraft,
  });
  hotkeysRef.current = {
    streamsData,
    streamStates,
    push: handlePushToKt,
    cancel: handleCancelDraft,
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const { streamsData: data, streamStates: states, push, cancel } =
        hotkeysRef.current;
      const isSave =
        (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s";
      if (isSave) {
        const dirtyStream = data?.streams.find((stream) => {
          const st = states[stream.id];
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
          void push(dirtyStream.id);
        }
        return;
      }

      if (event.key === "Escape") {
        const dirtyStreams =
          data?.streams.filter((stream) => {
            const st = states[stream.id];
            return (
              st && !st.pushing && isStreamDraftDirty(st.draft, st.baseline)
            );
          }) ?? [];
        if (dirtyStreams.length > 0) {
          event.preventDefault();
          for (const stream of dirtyStreams) {
            cancel(stream.id);
          }
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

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

  const setAddQueryFocus = (streamId: number) => {
    setStreamStates((prev) => ({
      ...prev,
      [streamId]: {
        ...prev[streamId],
        addDropdownOpen: true,
      },
    }));
  };

  const setAddQueryChange = (streamId: number, val: string) => {
    setStreamStates((prev) => ({
      ...prev,
      [streamId]: {
        ...prev[streamId],
        addQuery: val,
        selectedToAdd: null,
        addDropdownOpen: true,
      },
    }));
  };

  const setSelectOfferToAdd = (streamId: number, offer: OfferItem) => {
    setStreamStates((prev) => ({
      ...prev,
      [streamId]: {
        ...prev[streamId],
        selectedToAdd: offer,
        addQuery: `[${offer.id}] ${offer.name}`,
        addDropdownOpen: false,
      },
    }));
  };

  return {
    streamStates,
    setStreamStates,
    initStreamStatesFromData,
    anyPushing,
    anyDirty,
    splitPresets,
    splitPresetBusy,
    handleTogglePin,
    handleShareChange,
    handleRemoveOffer,
    handleBringBackOffer,
    handleAddOffer,
    handleCancelDraft,
    handlePushToKt,
    handleSaveSplitPreset,
    handleApplySplitPreset,
    setAddQueryFocus,
    setAddQueryChange,
    setSelectOfferToAdd,
  };
}

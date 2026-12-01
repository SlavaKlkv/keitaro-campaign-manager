import { useSplitPresets } from "./useSplitPresets";
import { useEditorShortcuts } from "./useEditorShortcuts";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../../api/client";
import type { PromptOptions } from "../../hooks/useConfirmDialog";
import type {
  CampaignStreamsResponse,
  MetaResponse,
  OfferItem,
  PendingRollback,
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
  fetchStreamsFromKt: (
    campaignId: number,
    preserveDrafts?: boolean,
  ) => Promise<void>;
  setCampaignActionError: (msg: string | null) => void;
  setCampaignActionSuccess: (msg: string | null) => void;
  prompt: (options: PromptOptions) => Promise<string | null>;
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
  prompt,
}: UseStreamDraftsParams) {
  const [streamStates, setStreamStates] = useState<Record<number, StreamState>>(
    {},
  );
  const {
    splitPresets,
    splitPresetBusy,
    handleSaveSplitPreset,
    handleApplySplitPreset,
  } = useSplitPresets({
    meta,
    streamStates,
    setStreamStates,
    setCampaignActionError,
    setCampaignActionSuccess,
    prompt,
  });

  const initStreamStatesFromData = useCallback(
    (data: CampaignStreamsResponse, preserveDrafts = false) => {
      setStreamStates((prev) => {
        const next: Record<number, StreamState> = {};
        for (const stream of data.streams) {
          const previous = prev[stream.id];
          if (
            preserveDrafts &&
            previous &&
            (previous.pushing ||
              isStreamDraftDirty(previous.draft, previous.baseline))
          ) {
            next[stream.id] = previous;
            continue;
          }
          const prevOffers = previous?.draft ?? [];
          const offers = toDraftOffers(stream, prevOffers);
          // Фоновый refetch (preserveDrafts) не должен сбрасывать flash-баннеры:
          // после успешного PUSH draft уже чистый, иначе success исчезает раньше
          // централизованного autoHide FlashAlert (success → 5с).
          next[stream.id] = {
            baseline: offers,
            baselineRevision: data.revision,
            draft: offers,
            validationError: null,
            pushing: false,
            pushError: preserveDrafts ? (previous?.pushError ?? null) : null,
            pushSuccess: preserveDrafts
              ? (previous?.pushSuccess ?? null)
              : null,
            rollbackNotice: preserveDrafts
              ? (previous?.rollbackNotice ?? null)
              : null,
            addQuery: "",
            selectedToAdd: null,
            addDropdownOpen: false,
          };
        }
        return next;
      });
    },
    [],
  );

  useEffect(() => {
    if (!pendingRollback || !streamsData) return;
    if (streamsData.campaign.id !== pendingRollback.campaignId) return;
    const targetStream = streamsData.streams.find(
      (s) => s.id === pendingRollback.streamId,
    );
    if (!targetStream) return;

    setStreamStates((prev) => {
      const st = prev[pendingRollback.streamId];
      if (!st) return prev;

      const snapshotActiveMap = new Map(
        pendingRollback.offers
          .filter((o) => o.state !== "disabled")
          .map((o) => [o.offer_id, o]),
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
      const snapshotDirty = isStreamDraftDirty(nextDraft, st.baseline);
      // «Стало» часто уже лежит в Keitaro: черновик чистый, PUSH не нужен.
      const validationError =
        snapshotDirty && activeSum !== 100
          ? `Сумма долей снимка равна ${activeSum}% вместо 100%. Скорректируйте доли перед PUSH TO KT.`
          : null;
      const rollbackNotice = snapshotDirty
        ? `В черновик загружен снимок из журнала #${pendingRollback.logId} (${pendingRollback.label}). Проверьте изменения и нажмите PUSH TO KT.`
        : `Снимок из журнала #${pendingRollback.logId} (${pendingRollback.label}) уже совпадает с потоком в Keitaro. Отправлять изменения не нужно.`;

      return {
        ...prev,
        [pendingRollback.streamId]: {
          ...st,
          draft: nextDraft,
          validationError,
          pushError: null,
          pushSuccess: null,
          rollbackNotice,
        },
      };
    });

    onClearPendingRollback?.();
  }, [pendingRollback, streamsData, onClearPendingRollback]);

  const anyPushing = useMemo(
    () => Object.values(streamStates).some((s) => s.pushing),
    [streamStates],
  );

  const anyDirty = useMemo(
    () =>
      Object.values(streamStates).some((s) =>
        isStreamDraftDirty(s.draft, s.baseline),
      ),
    [streamStates],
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
      prevState: StreamState,
    ) => {
      offers: DraftOffer[];
      extra?: Partial<StreamState>;
      fixedOfferId?: number;
    },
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
          rollbackNotice: null,
        },
      };
    });
  };

  const handleTogglePin = (streamId: number, offerId: number) => {
    updateStreamDraft(streamId, (draft) => ({
      offers: draft.map((o) =>
        o.offer_id === offerId ? { ...o, pinned: !o.pinned } : o,
      ),
    }));
  };

  const handleShareChange = (
    streamId: number,
    offerId: number,
    raw: string,
  ) => {
    // Убираем ведущие нули («09» → «9»), иначе в type=number они залипали в DOM.
    const normalized = raw.replace(/^0+(?=\d)/, "");
    const parsed =
      normalized === ""
        ? 0
        : Math.max(0, Math.min(100, Math.trunc(Number(normalized))));
    const nextShare = Number.isNaN(parsed) ? 0 : parsed;
    updateStreamDraft(streamId, (draft) => ({
      offers: draft.map((o) =>
        o.offer_id === offerId ? { ...o, share: nextShare } : o,
      ),
      fixedOfferId: offerId,
    }));
  };

  const handleRemoveOffer = (streamId: number, offerId: number) => {
    updateStreamDraft(streamId, (draft) => ({
      offers: draft.map((o) =>
        o.offer_id === offerId
          ? { ...o, removed: true, pinned: false, share: 0 }
          : o,
      ),
    }));
  };

  const handleBringBackOffer = (streamId: number, offerId: number) => {
    updateStreamDraft(streamId, (draft) => ({
      offers: draft.map((o) =>
        o.offer_id === offerId
          ? { ...o, removed: false, pinned: false, removedExternally: false }
          : o,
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
              ? {
                  ...o,
                  removed: false,
                  pinned: false,
                  removedExternally: false,
                }
              : o,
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
      const saved = await api.updateStreamOffers(
        selectedCampaignId,
        streamId,
        activeOffers.map((o) => ({
          offer_id: o.offer_id,
          share: o.share,
        })),
        current.baselineRevision,
      );
      setStreamStates((prev) => {
        const st = prev[streamId];
        if (!st) return prev;
        return {
          ...Object.fromEntries(
            Object.entries(prev).map(([id, state]) => [
              id,
              {
                ...state,
                baselineRevision:
                  state.baselineRevision === current.baselineRevision
                    ? (saved.revision ?? state.baselineRevision)
                    : state.baselineRevision,
              },
            ]),
          ),
          [streamId]: {
            ...st,
            baseline: sentSnapshot,
            baselineRevision: saved.revision ?? st.baselineRevision,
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

  useEditorShortcuts({
    streamsData,
    streamStates,
    push: handlePushToKt,
    cancel: handleCancelDraft,
  });

  const setAddQueryFocus = (streamId: number) => {
    setStreamStates((prev) => ({
      ...prev,
      [streamId]: {
        ...prev[streamId],
        addDropdownOpen: true,
      },
    }));
  };

  const setAddDropdownClose = (streamId: number) => {
    setStreamStates((prev) => {
      const current = prev[streamId];
      if (!current || !current.addDropdownOpen) return prev;
      return {
        ...prev,
        [streamId]: {
          ...current,
          addDropdownOpen: false,
        },
      };
    });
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

  const dismissStreamFlash = (
    streamId: number,
    field: "pushSuccess" | "pushError" | "rollbackNotice" | "validationError",
  ) => {
    setStreamStates((prev) => {
      const current = prev[streamId];
      if (!current) return prev;
      return {
        ...prev,
        [streamId]: {
          ...current,
          [field]: null,
        },
      };
    });
  };

  const acceptWrittenRevision = (
    revision?: string | null,
    previousRevision?: string | null,
  ) => {
    if (!revision) return;
    setStreamStates((prev) =>
      Object.fromEntries(
        Object.entries(prev).map(([id, state]) => [
          id,
          {
            ...state,
            baselineRevision:
              state.baselineRevision === previousRevision
                ? revision
                : state.baselineRevision,
          },
        ]),
      ),
    );
  };

  return {
    acceptWrittenRevision,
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
    setAddDropdownClose,
    setAddQueryChange,
    setSelectOfferToAdd,
    dismissStreamFlash,
  };
}

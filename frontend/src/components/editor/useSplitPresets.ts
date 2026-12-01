import {
  useCallback,
  useEffect,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { api } from "../../api/client";
import type { PromptOptions } from "../../hooks/useConfirmDialog";
import type {
  CampaignTemplateItem,
  MetaResponse,
  StreamInfo,
} from "../../types";
import type { DraftOffer } from "../../utils/weights";
import type { StreamState } from "./types";
interface Params {
  meta: MetaResponse | null;
  streamStates: Record<number, StreamState>;
  setStreamStates: Dispatch<SetStateAction<Record<number, StreamState>>>;
  setCampaignActionError: (message: string | null) => void;
  setCampaignActionSuccess: (message: string | null) => void;
  prompt: (options: PromptOptions) => Promise<string | null>;
}
/** Хранение пресетов сплита и их применение к локальному черновику. */
export function useSplitPresets({
  meta,
  streamStates,
  setStreamStates,
  setCampaignActionError,
  setCampaignActionSuccess,
  prompt,
}: Params) {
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

  const handleSaveSplitPreset = async (stream: StreamInfo) => {
    const st = streamStates[stream.id];
    if (!st) return;
    const activeOffers = st.draft.filter((o) => !o.removed && o.share > 0);
    if (activeOffers.length === 0) return;

    const presetName = await prompt({
      title: "Сохранить пресет сплита",
      message: "Название пресета сплита:",
      defaultValue: `${stream.name} (${activeOffers.map((o) => `${o.share}%`).join("/")})`,
      confirmLabel: "Сохранить",
    });
    if (!presetName) return;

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
          : "Не удалось сохранить пресет сплита",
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

  return {
    splitPresets,
    splitPresetBusy,
    handleSaveSplitPreset,
    handleApplySplitPreset,
  };
}

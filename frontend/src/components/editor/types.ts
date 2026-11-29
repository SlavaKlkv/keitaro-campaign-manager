import type { OfferItem, StreamFilterItem, StreamInfo } from "../../types";
import type { DraftOffer } from "../../utils/weights";

export interface StreamState {
  baselineRevision?: string | null;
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

export function formatFilters(filters: StreamFilterItem[]): string {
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

export function toDraftOffers(
  stream: StreamInfo,
  previousOffers: DraftOffer[] = [],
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

import type { OfferDetailResponse } from "../../types";
import { entityStateLabel } from "../../utils/statusLabels";

export const formatPayout = (offer: OfferDetailResponse) => {
  if (offer.payout_value === null || offer.payout_value === undefined) {
    return "—";
  }
  const parts = [String(offer.payout_value)];
  if (offer.payout_currency) parts.push(offer.payout_currency);
  if (offer.payout_type) parts.push(`(${offer.payout_type})`);
  return parts.join(" ");
};

export const renderStateBadge = (state?: string | null) => {
  if (!state) return <span className="muted-cell">—</span>;
  const badgeClass =
    state === "active"
      ? "status-success"
      : state === "disabled" || state === "archived"
        ? "status-warning"
        : "";
  return (
    <span className={`status-badge ${badgeClass}`}>
      {entityStateLabel(state)}
    </span>
  );
};

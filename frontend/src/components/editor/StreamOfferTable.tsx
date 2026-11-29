import type { DraftOffer } from "../../utils/weights";
interface Props {
  visibleOffers: DraftOffer[];
  activeSum: number;
  streamId: number;
  pushing: boolean;
  onShareChange: (streamId: number, offerId: number, rawValue: string) => void;
  onTogglePin: (streamId: number, offerId: number) => void;
  onBringBackOffer: (streamId: number, offerId: number) => void;
  onRemoveOffer: (streamId: number, offerId: number) => void;
}

export function StreamOfferTable({
  visibleOffers,
  activeSum,
  streamId,
  pushing,
  onShareChange,
  onTogglePin,
  onBringBackOffer,
  onRemoveOffer,
}: Props) {
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead>
          <tr>
            <th>Offer</th>
            <th className="col-share">Share (сумма: {activeSum}%)</th>
            <th className="col-actions">Actions</th>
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
                    <span className="mono-id">#{offer.offer_id}</span>
                    <span>{offer.name}</span>
                    {offer.removed && <span className="tag">(removed)</span>}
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
                      disabled={offer.removed || pushing}
                      aria-label={`Доля для оффера ${offer.name}`}
                      className="share-input"
                      value={offer.share}
                      onChange={(e) =>
                        onShareChange(streamId, offer.offer_id, e.target.value)
                      }
                    />
                    <span className="muted-copy">%</span>
                    <button
                      type="button"
                      disabled={offer.removed || pushing}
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
                      className={`pin-btn ${offer.pinned ? "pinned" : ""}`}
                      onClick={() => onTogglePin(streamId, offer.offer_id)}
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
                      disabled={pushing}
                      onClick={() => onBringBackOffer(streamId, offer.offer_id)}
                    >
                      BRING BACK
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      disabled={pushing}
                      onClick={() => onRemoveOffer(streamId, offer.offer_id)}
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
  );
}

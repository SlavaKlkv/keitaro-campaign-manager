import { useEffect, useState } from "react";
import type { useOfferDetails } from "./useOfferDetails";
import { formatPayout } from "./formatting";
import { FlashAlert } from "../FlashAlert";

export function OfferDetailPanel({
  selectedOfferId,
  offerDetail,
  detailLoading,
  detailError,
  closeDetail,
}: Pick<
  ReturnType<typeof useOfferDetails>,
  | "selectedOfferId"
  | "offerDetail"
  | "detailLoading"
  | "detailError"
  | "closeDetail"
>) {
  const [errorHidden, setErrorHidden] = useState(false);

  useEffect(() => {
    setErrorHidden(false);
  }, [detailError, selectedOfferId]);

  return (
    <>
      {selectedOfferId !== null && (
        <div className="ref-detail-panel" aria-live="polite">
          <div className="ref-detail-head">
            <strong>Карточка оффера #{selectedOfferId}</strong>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={closeDetail}
            >
              Закрыть
            </button>
          </div>
          {detailLoading && (
            <p className="muted-copy">Загрузка деталей оффера…</p>
          )}
          {detailError && !errorHidden && (
            <FlashAlert
              variant="danger"
              message={detailError}
              onDismiss={() => setErrorHidden(true)}
            />
          )}
          {offerDetail && (
            <dl className="result-meta">
              <div>
                <dt>Название</dt>
                <dd>{offerDetail.name}</dd>
              </div>
              <div>
                <dt>Статус / Тип</dt>
                <dd>
                  {offerDetail.state ?? "—"} / {offerDetail.offer_type ?? "—"}
                </dd>
              </div>
              <div>
                <dt>Выплата</dt>
                <dd>{formatPayout(offerDetail)}</dd>
              </div>
              <div>
                <dt>Страны</dt>
                <dd>
                  {offerDetail.country.length > 0
                    ? offerDetail.country.join(", ")
                    : "—"}
                </dd>
              </div>
              <div>
                <dt>Action</dt>
                <dd>
                  <code>{offerDetail.action_type ?? "—"}</code>
                </dd>
              </div>
              <div>
                <dt>Affiliate Network ID</dt>
                <dd>{offerDetail.affiliate_network_id ?? "—"}</dd>
              </div>
              {offerDetail.action_payload && (
                <div className="tracking-url-cell">
                  <dt>Action Payload / URL</dt>
                  <dd>
                    <code>{offerDetail.action_payload}</code>
                  </dd>
                </div>
              )}
              {offerDetail.notes && (
                <div className="tracking-url-cell">
                  <dt>Заметки</dt>
                  <dd>{offerDetail.notes}</dd>
                </div>
              )}
            </dl>
          )}
        </div>
      )}
    </>
  );
}

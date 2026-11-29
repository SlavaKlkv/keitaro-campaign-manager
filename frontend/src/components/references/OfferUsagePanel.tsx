import type { useOfferDetails } from "./useOfferDetails";
import { renderStateBadge } from "./formatting";

export function OfferUsagePanel({
  usageOfferId,
  offerUsage,
  usageLoading,
  usageError,
  closeUsage,
  onOpenInEditor,
}: Pick<
  ReturnType<typeof useOfferDetails>,
  "usageOfferId" | "offerUsage" | "usageLoading" | "usageError" | "closeUsage"
> & { onOpenInEditor: (campaignId: number) => void }) {
  return (
    <>
      {usageOfferId !== null && (
        <div className="ref-detail-panel" aria-live="polite">
          <div className="ref-detail-head">
            <strong>Использование оффера #{usageOfferId}</strong>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={closeUsage}
            >
              Закрыть
            </button>
          </div>
          {usageLoading && <p className="muted-copy">Поиск кампаний…</p>}
          {usageError && (
            <div className="alert alert-danger" role="alert">
              {usageError}
            </div>
          )}
          {offerUsage && (
            <>
              <p className="muted-copy">
                Кампаний: <strong>{offerUsage.total_campaigns}</strong> ·
                Потоков: <strong>{offerUsage.total_streams}</strong>
              </p>
              {offerUsage.usages.length === 0 ? (
                <p className="empty-state">
                  Оффер не используется ни в одной активной кампании.
                </p>
              ) : (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Кампания</th>
                        <th>Поток</th>
                        <th className="num-col">Доля</th>
                        <th>Статус</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {offerUsage.usages.map((u) => (
                        <tr key={`${u.campaign_id}-${u.stream_id}`}>
                          <td>
                            <span className="mono-id">#{u.campaign_id}</span>{" "}
                            {u.campaign_name}
                          </td>
                          <td>
                            <span className="mono-id">#{u.stream_id}</span>{" "}
                            {u.stream_name}
                          </td>
                          <td className="num-col">{u.share}%</td>
                          <td>{renderStateBadge(u.campaign_state)}</td>
                          <td className="nowrap">
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => onOpenInEditor(u.campaign_id)}
                            >
                              Открыть в редакторе
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}

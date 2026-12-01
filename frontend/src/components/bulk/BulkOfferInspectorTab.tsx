import { SearchableSelect } from "../Autocomplete";
import { useEffect, useState } from "react";
import { api } from "../../api/client";
import type { MetaResponse, OfferUsageResponse } from "../../types";
import { entityStateLabel } from "../../utils/statusLabels";
import { FlashAlert } from "../FlashAlert";

interface BulkOfferInspectorTabProps {
  meta: MetaResponse | null;
  onOpenInEditor: (campaignId: number) => void;
  onOpenInReplace: (offerId: string) => void;
}

/** Вкладка инспектора использования оффера во всех кампаниях и потоках. */
export function BulkOfferInspectorTab({
  meta,
  onOpenInEditor,
  onOpenInReplace,
}: BulkOfferInspectorTabProps) {
  const [inspectOfferId, setInspectOfferId] = useState<string>("");
  const [inspectBusy, setInspectBusy] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [inspectNoticeHidden, setInspectNoticeHidden] = useState(false);
  const [inspectResult, setInspectResult] = useState<OfferUsageResponse | null>(
    null
  );

  useEffect(() => {
    if (!meta) return;
    if (!inspectOfferId && meta.offers.length > 0) {
      setInspectOfferId(String(meta.offers[0].id));
    }
  }, [meta, inspectOfferId]);

  const handleInspectOffer = async () => {
    if (!inspectOfferId) return;
    setInspectBusy(true);
    setInspectError(null);
    setInspectResult(null);
    try {
      const res = await api.getOfferUsage(Number(inspectOfferId));
      setInspectNoticeHidden(false);
      setInspectResult(res);
    } catch (err) {
      setInspectError(
        err instanceof Error ? err.message : "Не удалось проверить оффер"
      );
    } finally {
      setInspectBusy(false);
    }
  };

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <p className="eyebrow">Офферы</p>
          <h2 className="page-title">Где используется оффер</h2>
          <p className="muted-copy">
            Показывает все кампании и потоки, в которых сейчас участвует
            выбранный оффер, его долю и статус.
          </p>
        </div>
      </div>

      <div className="form-grid">
        <div className="field field-span-2">
          <label htmlFor="inspect-offer">Оффер</label>
          <SearchableSelect
            id="inspect-offer"
            value={inspectOfferId}
            onValueChange={(value) => setInspectOfferId(value)}
            disabled={!meta}
          >
            {meta?.offers.map((o) => (
              <option key={o.id} value={o.id}>
                #{o.id} · {o.name} ({o.state || "active"})
              </option>
            ))}
          </SearchableSelect>
        </div>
      </div>

      <div className="btn-row" style={{ marginTop: "1rem" }}>
        <button
          type="button"
          className="btn btn-primary"
          disabled={inspectBusy || !inspectOfferId}
          onClick={() => void handleInspectOffer()}
        >
          {inspectBusy ? "Поиск…" : "Найти использования"}
        </button>
        {inspectOfferId && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => onOpenInReplace(inspectOfferId)}
          >
            Перейти к замене оффера →
          </button>
        )}
      </div>

      {inspectError && (
        <FlashAlert
          variant="danger"
          message={inspectError}
          onDismiss={() => setInspectError(null)}
          style={{ marginTop: "0.875rem" }}
        />
      )}

      {inspectResult && (
        <div className="stack" style={{ marginTop: "1rem" }}>
          {!inspectNoticeHidden && (
            <FlashAlert
              variant="success"
              message={`Оффер #${inspectResult.offer.id} «${inspectResult.offer.name}»: найден в ${inspectResult.total_campaigns} кампаниях, ${inspectResult.total_streams} потоках.`}
              onDismiss={() => setInspectNoticeHidden(true)}
            />
          )}
          {inspectResult.usages.length > 0 && (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Кампания</th>
                    <th>Поток</th>
                    <th>Доля</th>
                    <th>Статус оффера</th>
                    <th>Действие</th>
                  </tr>
                </thead>
                <tbody>
                  {inspectResult.usages.map((u) => (
                    <tr key={`${u.campaign_id}-${u.stream_id}`}>
                      <td>
                        #{u.campaign_id} · {u.campaign_name}
                      </td>
                      <td>
                        #{u.stream_id} · {u.stream_name}
                      </td>
                      <td>
                        <strong>{u.share}%</strong>
                      </td>
                      <td>
                        <span
                          className={`status-badge ${
                            u.offer_state === "active"
                              ? "status-success"
                              : "status-warning"
                          }`}
                        >
                          {entityStateLabel(u.offer_state)}
                        </span>
                      </td>
                      <td>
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
        </div>
      )}
    </section>
  );
}

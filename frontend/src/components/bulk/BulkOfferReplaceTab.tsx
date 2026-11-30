import { SearchableSelect } from "../Autocomplete";
import { useEffect, useState } from "react";
import { api } from "../../api/client";
import { FlashAlert } from "../FlashAlert";
import type {
  BulkOfferReplaceApplyResponse,
  BulkOfferReplacePreviewResponse,
  MetaResponse,
} from "../../types";

interface BulkOfferReplaceTabProps {
  meta: MetaResponse | null;
  sourceOfferId: string;
  onSourceOfferIdChange: (offerId: string) => void;
}

/** Вкладка массовой замены или отключения оффера во всех потоках. */
export function BulkOfferReplaceTab({
  meta,
  sourceOfferId,
  onSourceOfferIdChange,
}: BulkOfferReplaceTabProps) {
  const [replaceMode, setReplaceMode] = useState<"replace" | "disable">(
    "replace",
  );
  const [targetOfferId, setTargetOfferId] = useState<string>("");
  const [replaceLoading, setReplaceLoading] = useState(false);
  const [replaceError, setReplaceError] = useState<string | null>(null);
  const [rawPreview, setReplacePreview] =
    useState<BulkOfferReplacePreviewResponse | null>(null);
  const [skippedNoticeHidden, setSkippedNoticeHidden] = useState(false);
  const [replaceApplyResult, setReplaceApplyResult] =
    useState<BulkOfferReplaceApplyResponse | null>(null);

  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const requestKey = JSON.stringify([
    sourceOfferId,
    targetOfferId,
    replaceMode,
  ]);
  const replacePreview = previewKey === requestKey ? rawPreview : null;

  useEffect(() => {
    if (!meta) return;
    if (!targetOfferId && meta.offers.length > 1) {
      setTargetOfferId(String(meta.offers[1].id));
    }
  }, [meta, targetOfferId]);

  const handlePreviewReplace = async () => {
    setReplaceError(null);
    setReplacePreview(null);
    setReplaceApplyResult(null);
    setReplaceLoading(true);
    try {
      const res = await api.previewBulkOfferReplace({
        source_offer_id: Number(sourceOfferId),
        target_offer_id:
          replaceMode === "replace" ? Number(targetOfferId) : null,
      });
      setSkippedNoticeHidden(false);
      setReplacePreview(res);
      setPreviewKey(requestKey);
    } catch (err) {
      setReplaceError(
        err instanceof Error ? err.message : "Ошибка предпросмотра замены",
      );
    } finally {
      setReplaceLoading(false);
    }
  };

  const handleApplyReplace = async () => {
    if (!replacePreview) return;
    setReplaceError(null);
    setReplaceLoading(true);
    try {
      const res = await api.applyBulkOfferReplace({
        expected_versions: replacePreview?.versions,
        source_offer_id: Number(sourceOfferId),
        target_offer_id:
          replaceMode === "replace" ? Number(targetOfferId) : null,
      });
      setReplaceApplyResult(res);
      setReplacePreview(null);
    } catch (err) {
      setReplaceError(
        err instanceof Error
          ? err.message
          : "Ошибка применения массовой замены",
      );
    } finally {
      setReplaceLoading(false);
    }
  };

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <p className="eyebrow">Офферы</p>
          <h2 className="page-title">Замена или отключение оффера</h2>
          <p className="muted-copy">
            Находит все активные потоки с указанным оффером, перераспределяет
            доли до 100% и показывает предпросмотр до применения.
          </p>
        </div>
      </div>

      <div className="form-grid-3">
        <div className="field">
          <label htmlFor="replace-src">Заменяемый оффер</label>
          <SearchableSelect
            id="replace-src"
            value={sourceOfferId}
            onValueChange={(value) => onSourceOfferIdChange(value)}
            disabled={!meta}
          >
            {meta?.offers.map((o) => (
              <option key={o.id} value={o.id}>
                #{o.id} · {o.name}
              </option>
            ))}
          </SearchableSelect>
        </div>

        <div className="field">
          <label htmlFor="replace-mode">Режим</label>
          <select
            id="replace-mode"
            value={replaceMode}
            onChange={(e) =>
              setReplaceMode(e.target.value as "replace" | "disable")
            }
          >
            <option value="replace">Заменить на другой оффер</option>
            <option value="disable">Отключить в потоках</option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="replace-dst">Целевой оффер</label>
          <SearchableSelect
            id="replace-dst"
            value={targetOfferId}
            onValueChange={(value) => setTargetOfferId(value)}
            disabled={!meta || replaceMode === "disable"}
          >
            {meta?.offers.map((o) => (
              <option key={o.id} value={o.id}>
                #{o.id} · {o.name}
              </option>
            ))}
          </SearchableSelect>
        </div>
      </div>

      <div className="btn-row" style={{ marginTop: "1rem" }}>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={replaceLoading || !sourceOfferId}
          onClick={() => void handlePreviewReplace()}
        >
          {replaceLoading ? "Расчёт…" : "Предпросмотр"}
        </button>
        {replacePreview && replacePreview.affected_streams.length > 0 && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={replaceLoading}
            onClick={() => void handleApplyReplace()}
          >
            Применить ({replacePreview.affected_streams.length} пот.)
          </button>
        )}
      </div>

      {replaceError && (
        <FlashAlert
          variant="danger"
          message={replaceError}
          onDismiss={() => setReplaceError(null)}
          style={{ marginTop: "0.875rem" }}
        />
      )}

      {replacePreview && (
        <div className="stack" style={{ marginTop: "1rem" }}>
          {replacePreview.affected_streams.length === 0 ? (
            <p className="muted-copy">
              Подходящих потоков для изменения не найдено.
            </p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Кампания</th>
                    <th>Поток</th>
                    <th>Изменение долей (было → стало)</th>
                  </tr>
                </thead>
                <tbody>
                  {replacePreview.affected_streams.map((s) => (
                    <tr key={s.stream_id}>
                      <td>
                        #{s.campaign_id} · {s.campaign_name}
                      </td>
                      <td>
                        #{s.stream_id} · {s.stream_name}
                      </td>
                      <td>
                        <ul className="diff-list">
                          {s.diff.map((d) => (
                            <li key={d.offer_id} className="diff-item">
                              <span className="mono-id">#{d.offer_id}</span>{" "}
                              <span>{d.name}:</span> {d.before_share ?? 0}% →{" "}
                              <strong>{d.after_share ?? 0}%</strong>
                            </li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {replacePreview.skipped_streams.length > 0 && !skippedNoticeHidden && (
            <FlashAlert
              variant="warning"
              autoHideMs={0}
              dismissKey={`skipped-${replacePreview.skipped_streams.length}`}
              message={
                <>
                  <strong>
                    Пропущено потоков ({replacePreview.skipped_streams.length}):
                  </strong>
                  <ul className="diff-list">
                    {replacePreview.skipped_streams.map((sk) => (
                      <li key={sk.stream_id} className="diff-item">
                        Кампания #{sk.campaign_id}, поток #{sk.stream_id}:{" "}
                        {sk.reason}
                      </li>
                    ))}
                  </ul>
                </>
              }
              onDismiss={() => setSkippedNoticeHidden(true)}
            />
          )}
        </div>
      )}

      {replaceApplyResult && (
        <FlashAlert
          variant="success"
          message={`Применено потоков: ${replaceApplyResult.succeeded} из ${replaceApplyResult.total_streams} (ошибок: ${replaceApplyResult.failed})`}
          onDismiss={() => setReplaceApplyResult(null)}
          style={{ marginTop: "1rem" }}
        />
      )}
    </section>
  );
}

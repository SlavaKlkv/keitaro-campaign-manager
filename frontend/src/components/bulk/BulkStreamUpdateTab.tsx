import { useState } from "react";
import { api } from "../../api/client";
import { FlashAlert } from "../FlashAlert";
import type {
  BulkStreamUpdateApplyResponse,
  BulkStreamUpdatePreviewResponse,
  CampaignSummary,
} from "../../types";

interface BulkStreamUpdateTabProps {
  campaigns: CampaignSummary[];
}

function parseGeos(raw: string): string[] {
  return raw
    .split(/[\s,;]+/)
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
}

/** Вкладка массового обновления GEO-фильтров и Redirect URL потоков. */
export function BulkStreamUpdateTab({ campaigns }: BulkStreamUpdateTabProps) {
  const [streamUpdIds, setStreamUpdIds] = useState<number[]>([]);
  const [streamUpdUrl, setStreamUpdUrl] = useState<string>("");
  const [streamUpdAddGeos, setStreamUpdAddGeos] = useState<string>("");
  const [streamUpdRemoveGeos, setStreamUpdRemoveGeos] = useState<string>("");
  const [streamUpdBusy, setStreamUpdBusy] = useState(false);
  const [streamUpdError, setStreamUpdError] = useState<string | null>(null);
  const [rawPreview, setStreamUpdPreview] =
    useState<BulkStreamUpdatePreviewResponse | null>(null);
  const [streamUpdResult, setStreamUpdResult] =
    useState<BulkStreamUpdateApplyResponse | null>(null);

  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const requestKey = JSON.stringify([
    streamUpdIds,
    streamUpdUrl,
    streamUpdAddGeos,
    streamUpdRemoveGeos,
  ]);
  const streamUpdPreview = previewKey === requestKey ? rawPreview : null;

  const addCountries = parseGeos(streamUpdAddGeos);
  const removeCountries = parseGeos(streamUpdRemoveGeos);
  const overlappingGeos = addCountries.filter((code) =>
    removeCountries.includes(code),
  );
  const hasOps =
    Boolean(streamUpdUrl.trim()) ||
    addCountries.length > 0 ||
    removeCountries.length > 0;
  const canPreview =
    !streamUpdBusy && streamUpdIds.length > 0 && hasOps;

  const handlePreviewStreamUpdate = async () => {
    if (streamUpdIds.length === 0 || !hasOps) return;
    setStreamUpdBusy(true);
    setStreamUpdError(null);
    setStreamUpdPreview(null);
    setStreamUpdResult(null);
    try {
      const res = await api.previewBulkStreamUpdate({
        campaign_ids: streamUpdIds,
        redirect_url: streamUpdUrl.trim() || null,
        add_countries: addCountries,
        remove_countries: removeCountries,
      });
      setStreamUpdPreview(res);
      setPreviewKey(requestKey);
    } catch (err) {
      setStreamUpdError(
        err instanceof Error ? err.message : "Ошибка предпросмотра",
      );
    } finally {
      setStreamUpdBusy(false);
    }
  };

  const handleApplyStreamUpdate = async () => {
    if (!streamUpdPreview || streamUpdPreview.affected_streams.length === 0) {
      return;
    }
    if (streamUpdIds.length === 0) return;
    setStreamUpdBusy(true);
    setStreamUpdError(null);
    setStreamUpdResult(null);
    try {
      const res = await api.applyBulkStreamUpdate({
        expected_versions: streamUpdPreview.versions,
        campaign_ids: streamUpdIds,
        redirect_url: streamUpdUrl.trim() || null,
        add_countries: addCountries,
        remove_countries: removeCountries,
      });
      setStreamUpdResult(res);
      setStreamUpdPreview(null);
      setPreviewKey(null);
    } catch (err) {
      setStreamUpdError(
        err instanceof Error
          ? err.message
          : "Ошибка массового обновления потоков",
      );
    } finally {
      setStreamUpdBusy(false);
    }
  };

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <p className="eyebrow">Потоки</p>
          <h1 className="page-title">Фильтры и URL потоков</h1>
          <p className="muted-copy">
            Обновите URL редиректа и/или добавьте/удалите страны в GEO-фильтрах
            выбранных кампаний с предпросмотром.
          </p>
        </div>
      </div>

      <div className="form-grid">
        <div className="field field-span-2">
          <label htmlFor="stream-upd-url">
            Новый URL редиректа (опционально)
          </label>
          <input
            id="stream-upd-url"
            type="url"
            placeholder="https://safe-page.example.com"
            value={streamUpdUrl}
            onChange={(e) => setStreamUpdUrl(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="stream-upd-add">Добавить GEO (через запятую)</label>
          <input
            id="stream-upd-add"
            type="text"
            placeholder="AT, CH"
            value={streamUpdAddGeos}
            onChange={(e) => setStreamUpdAddGeos(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="stream-upd-rem">Удалить GEO (через запятую)</label>
          <input
            id="stream-upd-rem"
            type="text"
            placeholder="RU, BY"
            value={streamUpdRemoveGeos}
            onChange={(e) => setStreamUpdRemoveGeos(e.target.value)}
          />
        </div>
        <div className="field field-span-2">
          <label>Выберите кампании ({streamUpdIds.length} выбрано)</label>
          <div
            className="table-wrap"
            style={{ maxHeight: "14rem", overflowY: "auto" }}
          >
            <table className="data-table">
              <tbody>
                {campaigns.map((c) => {
                  const checked = streamUpdIds.includes(c.id);
                  const toggle = () =>
                    setStreamUpdIds((prev) =>
                      prev.includes(c.id)
                        ? prev.filter((id) => id !== c.id)
                        : [...prev, c.id],
                    );
                  return (
                    <tr
                      key={c.id}
                      className="row-selectable"
                      aria-selected={checked}
                      onClick={toggle}
                    >
                      <td style={{ width: "2.5rem" }}>
                        <input
                          type="checkbox"
                          checked={checked}
                          aria-label={`Обновить ${c.name}`}
                          onChange={toggle}
                          onClick={(e) => e.stopPropagation()}
                        />
                      </td>
                      <td>
                        #{c.id} · {c.name}
                      </td>
                      <td>{c.group || "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {overlappingGeos.length > 0 && (
        <div
          className="alert alert-warning"
          role="status"
          style={{ marginTop: "0.875rem" }}
        >
          <span className="alert-message">
            Страны одновременно в «добавить» и «удалить» взаимно отменяются:{" "}
            {overlappingGeos.join(", ")}. Уберите дубли, иначе итогового
            изменения по ним не будет.
          </span>
        </div>
      )}

      <div className="btn-row" style={{ marginTop: "1rem" }}>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={!canPreview}
          onClick={() => void handlePreviewStreamUpdate()}
        >
          {streamUpdBusy ? "Загрузка…" : "Предпросмотр"}
        </button>
        {streamUpdPreview && streamUpdPreview.affected_streams.length > 0 && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={streamUpdBusy}
            onClick={() => void handleApplyStreamUpdate()}
          >
            Применить изменения ({streamUpdPreview.affected_streams.length} пот.)
          </button>
        )}
      </div>

      {streamUpdError && (
        <FlashAlert
          variant="danger"
          message={streamUpdError}
          onDismiss={() => setStreamUpdError(null)}
          style={{ marginTop: "0.875rem" }}
        />
      )}

      {streamUpdPreview && (
        <div className="stack" style={{ marginTop: "1rem" }}>
          {streamUpdPreview.affected_streams.length === 0 ? (
            <p className="muted-copy">
              Нет потоков с итоговым изменением: у выбранных кампаний GEO/URL уже
              совпадают с запросом
              {overlappingGeos.length > 0
                ? ` (учтена взаимная отмена: ${overlappingGeos.join(", ")})`
                : ""}
              .
            </p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Кампания</th>
                    <th>Поток</th>
                    <th>URL было → стало</th>
                    <th>GEO было → стало</th>
                  </tr>
                </thead>
                <tbody>
                  {streamUpdPreview.affected_streams.map((s) => (
                    <tr key={s.stream_id}>
                      <td>
                        #{s.campaign_id} · {s.campaign_name}
                      </td>
                      <td>
                        #{s.stream_id} · {s.stream_name}
                      </td>
                      <td>
                        {s.old_redirect_url || "—"} →{" "}
                        {s.new_redirect_url || "—"}
                      </td>
                      <td>
                        {s.old_countries.join(",") || "—"} →{" "}
                        {s.new_countries.join(",") || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {streamUpdResult && (
        <FlashAlert
          variant="success"
          message={`Обновлено потоков: ${streamUpdResult.succeeded} из ${streamUpdResult.total} (ошибок: ${streamUpdResult.failed}).`}
          onDismiss={() => setStreamUpdResult(null)}
          style={{ marginTop: "1rem" }}
        />
      )}
    </section>
  );
}

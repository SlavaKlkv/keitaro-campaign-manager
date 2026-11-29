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

  const handlePreviewStreamUpdate = async () => {
    if (streamUpdIds.length === 0) return;
    setStreamUpdBusy(true);
    setStreamUpdError(null);
    setStreamUpdPreview(null);
    setStreamUpdResult(null);
    try {
      const res = await api.previewBulkStreamUpdate({
        campaign_ids: streamUpdIds,
        redirect_url: streamUpdUrl.trim() || null,
        add_countries: parseGeos(streamUpdAddGeos),
        remove_countries: parseGeos(streamUpdRemoveGeos),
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
    if (!streamUpdPreview) return;
    if (streamUpdIds.length === 0) return;
    setStreamUpdBusy(true);
    setStreamUpdError(null);
    setStreamUpdResult(null);
    try {
      const res = await api.applyBulkStreamUpdate({
        expected_versions: streamUpdPreview?.versions,
        campaign_ids: streamUpdIds,
        redirect_url: streamUpdUrl.trim() || null,
        add_countries: parseGeos(streamUpdAddGeos),
        remove_countries: parseGeos(streamUpdRemoveGeos),
      });
      setStreamUpdResult(res);
      setStreamUpdPreview(null);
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
                  return (
                    <tr key={c.id}>
                      <td style={{ width: "2.5rem" }}>
                        <input
                          type="checkbox"
                          checked={checked}
                          aria-label={`Обновить ${c.name}`}
                          onChange={() =>
                            setStreamUpdIds((prev) =>
                              prev.includes(c.id)
                                ? prev.filter((id) => id !== c.id)
                                : [...prev, c.id],
                            )
                          }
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

      <div className="btn-row" style={{ marginTop: "1rem" }}>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={streamUpdBusy || streamUpdIds.length === 0}
          onClick={() => void handlePreviewStreamUpdate()}
        >
          {streamUpdBusy ? "Загрузка…" : "Предпросмотр"}
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={streamUpdBusy || streamUpdIds.length === 0}
          onClick={() => void handleApplyStreamUpdate()}
        >
          Применить изменения
        </button>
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
              Подходящих потоков для изменения не найдено.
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

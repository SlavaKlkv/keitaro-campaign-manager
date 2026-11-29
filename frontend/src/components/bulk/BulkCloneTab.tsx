import { useCampaignVersions } from "./useCampaignVersions";
import { useEffect, useState, type FormEvent } from "react";
import { api } from "../../api/client";
import type { CampaignSummary, CloneGeosResponse } from "../../types";
import { FlashAlert } from "../FlashAlert";

interface BulkCloneTabProps {
  campaigns: CampaignSummary[];
  onOpenInEditor: (campaignId: number) => void;
  onReloadCampaigns: () => Promise<void>;
}

/** Вкладка клонирования существующей кампании на набор GEO. */
export function BulkCloneTab({
  campaigns,
  onOpenInEditor,
  onReloadCampaigns,
}: BulkCloneTabProps) {
  const [cloneCampaignId, setCloneCampaignId] = useState<string>("");
  const [cloneGeosRaw, setCloneGeosRaw] = useState("DE, FR, ES");
  const [cloneSubmitting, setCloneSubmitting] = useState(false);
  const [cloneError, setCloneError] = useState<string | null>(null);
  const [baselineErrorHidden, setBaselineErrorHidden] = useState(false);
  const [cloneResult, setCloneResult] = useState<CloneGeosResponse | null>(
    null,
  );

  useEffect(() => {
    setCloneCampaignId((prev) =>
      prev && campaigns.some((c) => String(c.id) === prev)
        ? prev
        : campaigns.length > 0
          ? String(campaigns[0].id)
          : "",
    );
  }, [campaigns]);

  const baseline = useCampaignVersions(
    cloneCampaignId ? [Number(cloneCampaignId)] : [],
  );

  const handleCloneGeos = async (e: FormEvent) => {
    e.preventDefault();
    if (baseline.loading || baseline.error) return;
    setCloneError(null);
    setCloneResult(null);

    const geos = cloneGeosRaw
      .split(/[\s,;]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (geos.length === 0) {
      setCloneError("Укажите хотя бы один GEO-код через запятую.");
      return;
    }

    setCloneSubmitting(true);
    try {
      const res = await api.cloneCampaignToGeos(
        Number(cloneCampaignId),
        geos,
        baseline.versions,
      );
      setCloneResult(res);
      void onReloadCampaigns();
    } catch (err) {
      setCloneError(
        err instanceof Error ? err.message : "Ошибка клонирования на GEO",
      );
    } finally {
      setCloneSubmitting(false);
    }
  };

  useEffect(() => {
    setBaselineErrorHidden(false);
  }, [baseline.error]);

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <p className="eyebrow">Клонирование</p>
          <h2 className="page-title">Кампания на несколько GEO</h2>
          <p className="muted-copy">
            Копирует настройки и потоки выбранной кампании для каждого GEO,
            подменяя фильтр страны в Flow 1 и суффикс в имени.
          </p>
        </div>
      </div>

      <form className="form-grid" onSubmit={handleCloneGeos}>
        <div className="field">
          <label htmlFor="clone-cmp">Исходная кампания</label>
          <select
            id="clone-cmp"
            value={cloneCampaignId}
            onChange={(e) => setCloneCampaignId(e.target.value)}
            disabled={campaigns.length === 0}
          >
            {campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                #{c.id} · {c.name}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="clone-geos">Список GEO (через запятую)</label>
          <input
            id="clone-geos"
            type="text"
            value={cloneGeosRaw}
            onChange={(e) => setCloneGeosRaw(e.target.value)}
            placeholder="DE, FR, ES, IT"
          />
        </div>

        {(baseline.error || cloneError) && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={cloneSubmitting || baseline.loading}
            onClick={() => {
              baseline.reload();
            }}
          >
            Обновить версии кампаний
          </button>
        )}
        {baseline.error && !baselineErrorHidden && (
          <FlashAlert
            variant="danger"
            message={baseline.error}
            onDismiss={() => setBaselineErrorHidden(true)}
          />
        )}
        {cloneError && (
          <FlashAlert
            className="field-span-2"
            variant="danger"
            message={cloneError}
            onDismiss={() => setCloneError(null)}
          />
        )}

        <div className="form-actions field-span-2">
          <button
            type="submit"
            className="btn btn-primary"
            disabled={
              cloneSubmitting ||
              baseline.loading ||
              Boolean(baseline.error) ||
              !cloneCampaignId
            }
          >
            {cloneSubmitting ? "Клонирование…" : "Клонировать по GEO"}
          </button>
        </div>
      </form>

      {cloneResult && (
        <div className="table-wrap" style={{ marginTop: "1rem" }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>GEO</th>
                <th>Кампания</th>
                <th>Статус</th>
                <th>Действия</th>
              </tr>
            </thead>
            <tbody>
              {cloneResult.results.map((r) => (
                <tr key={r.country_code}>
                  <td>
                    <strong>{r.country_code}</strong>
                  </td>
                  <td>{r.name ?? "—"}</td>
                  <td>
                    <span
                      className={`status-badge ${
                        r.status === "success"
                          ? "status-success"
                          : "status-danger"
                      }`}
                    >
                      {r.status === "success"
                        ? "успех"
                        : r.status === "error"
                          ? "ошибка"
                          : r.status}
                    </span>
                  </td>
                  <td>
                    {r.status === "success" && r.campaign_id ? (
                      <div className="btn-row">
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => onOpenInEditor(r.campaign_id!)}
                        >
                          Открыть #{r.campaign_id}
                        </button>
                        {r.keitaro_url && (
                          <a
                            className="btn btn-secondary btn-sm"
                            href={r.keitaro_url}
                            target="_blank"
                            rel="noreferrer"
                          >
                            VIEW IN KT ↗
                          </a>
                        )}
                      </div>
                    ) : (
                      <span className="muted-cell">{r.error}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

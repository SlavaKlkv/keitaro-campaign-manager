import { SearchableSelect } from "../Autocomplete";
import { useEffect, useState } from "react";
import { api } from "../../api/client";
import { syncStatusLabel } from "../../utils/statusLabels";
import { FlashAlert } from "../FlashAlert";
import type {
  CampaignDiffAlignResponse,
  CampaignDiffResponse,
  CampaignSummary,
} from "../../types";

interface BulkDiffTabProps {
  campaigns: CampaignSummary[];
}

/** Вкладка сравнения кампаний с эталоном (Campaign Diff) и выравнивания. */
export function BulkDiffTab({ campaigns }: BulkDiffTabProps) {
  const [diffRefId, setDiffRefId] = useState<string>("");
  const [diffTargetIds, setDiffTargetIds] = useState<number[]>([]);
  const [diffBusy, setDiffBusy] = useState(false);
  const [diffError, setDiffError] = useState<string | null>(null);
  const [rawPreview, setDiffResult] = useState<CampaignDiffResponse | null>(
    null,
  );
  const [alignResult, setAlignResult] =
    useState<CampaignDiffAlignResponse | null>(null);

  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const requestKey = JSON.stringify([diffRefId, diffTargetIds]);
  const diffResult = previewKey === requestKey ? rawPreview : null;

  useEffect(() => {
    setDiffRefId((prev) =>
      prev && campaigns.some((c) => String(c.id) === prev)
        ? prev
        : campaigns.length > 0
          ? String(campaigns[0].id)
          : "",
    );
  }, [campaigns]);

  const handleRunDiff = async () => {
    if (!diffRefId || diffTargetIds.length === 0) return;
    setDiffBusy(true);
    setDiffError(null);
    setDiffResult(null);
    setAlignResult(null);
    try {
      const res = await api.diffCampaigns(Number(diffRefId), diffTargetIds);
      setDiffResult(res);
      setPreviewKey(requestKey);
    } catch (err) {
      setDiffError(
        err instanceof Error ? err.message : "Ошибка сравнения кампаний",
      );
    } finally {
      setDiffBusy(false);
    }
  };

  const handleAlignToRef = async () => {
    if (!diffResult) return;
    if (!diffRefId || diffTargetIds.length === 0) return;
    setDiffBusy(true);
    setDiffError(null);
    setAlignResult(null);
    try {
      const res = await api.alignCampaigns(
        Number(diffRefId),
        diffTargetIds,
        diffResult.versions,
      );
      setAlignResult(res);
      const updatedDiff = await api.diffCampaigns(
        Number(diffRefId),
        diffTargetIds,
      );
      setDiffResult(updatedDiff);
    } catch (err) {
      setDiffError(
        err instanceof Error ? err.message : "Ошибка выравнивания кампаний",
      );
    } finally {
      setDiffBusy(false);
    }
  };

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <p className="eyebrow">Сравнение</p>
          <h1 className="page-title">Сравнение кампаний</h1>
          <p className="muted-copy">
            Выберите эталонную кампанию и целевые, чтобы проверить расхождения
            по потокам, офферам, долям и при необходимости выровнять их по
            эталону.
          </p>
        </div>
      </div>

      <div className="form-grid">
        <div className="field field-span-2">
          <label htmlFor="diff-ref-cmp">Эталонная кампания</label>
          <SearchableSelect
            id="diff-ref-cmp"
            value={diffRefId}
            onValueChange={(value) => {
              setDiffRefId(value);
              setDiffTargetIds((prev) =>
                prev.filter((id) => String(id) !== value),
              );
            }}
          >
            {campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                #{c.id} · {c.name}
              </option>
            ))}
          </SearchableSelect>
        </div>

        <div className="field field-span-2">
          <label>Целевые кампании для сравнения</label>
          <div
            className="table-wrap"
            style={{ maxHeight: "14rem", overflowY: "auto" }}
          >
            <table className="data-table">
              <tbody>
                {campaigns
                  .filter((c) => String(c.id) !== diffRefId)
                  .map((c) => {
                    const checked = diffTargetIds.includes(c.id);
                    const toggle = () =>
                      setDiffTargetIds((prev) =>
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
                            aria-label={`Сравнить ${c.name}`}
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

      <div className="btn-row" style={{ marginTop: "1rem" }}>
        <button
          type="button"
          className="btn btn-primary"
          disabled={diffBusy || !diffRefId || diffTargetIds.length === 0}
          onClick={() => void handleRunDiff()}
        >
          {diffBusy ? "Сравнение…" : "Сравнить с эталоном"}
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={diffBusy || !diffRefId || diffTargetIds.length === 0}
          onClick={() => void handleAlignToRef()}
        >
          Выровнять по эталону
        </button>
      </div>

      {diffError && (
        <FlashAlert
          variant="danger"
          message={diffError}
          onDismiss={() => setDiffError(null)}
          style={{ marginTop: "0.875rem" }}
        />
      )}

      {alignResult && (
        <FlashAlert
          variant="success"
          message={`Выровнено кампаний: ${alignResult.succeeded} из ${alignResult.total} (ошибок: ${alignResult.failed}).`}
          onDismiss={() => setAlignResult(null)}
          style={{ marginTop: "0.875rem" }}
        />
      )}

      {diffResult && (
        <div className="stack" style={{ marginTop: "1rem" }}>
          {diffResult.targets.map((t) => (
            <div key={t.campaign_id} className="card">
              <div className="card-head">
                <strong>
                  #{t.campaign_id} · {t.campaign_name}
                </strong>
                <span
                  className={`status-badge ${
                    t.in_sync ? "status-success" : "status-warning"
                  }`}
                >
                  {syncStatusLabel(t.in_sync)}
                </span>
              </div>
              <ul className="diff-list" style={{ marginTop: "0.5rem" }}>
                {t.differences.map((d) => (
                  <li
                    key={`${t.campaign_id}-${d.stream_index}`}
                    className="diff-item"
                  >
                    <strong>
                      Поток #{d.stream_index} ({d.stream_name}):
                    </strong>{" "}
                    <span>{d.details}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

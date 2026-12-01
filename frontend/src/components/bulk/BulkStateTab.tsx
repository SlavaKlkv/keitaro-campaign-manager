import { SearchableSelect } from "../Autocomplete";
import { useCampaignVersions } from "./useCampaignVersions";
import { useEffect, useState } from "react";
import { api } from "../../api/client";
import {
  entityStateLabel,
  healthStatusLabel,
} from "../../utils/statusLabels";
import { FlashAlert } from "../FlashAlert";
import type {
  BulkCampaignStateResponse,
  CampaignHealthSummary,
  CampaignSummary,
  MetaResponse,
} from "../../types";

interface BulkStateTabProps {
  meta: MetaResponse | null;
  campaigns: CampaignSummary[];
  campaignsLoading?: boolean;
  campaignsHealth: Record<string, CampaignHealthSummary>;
  onReloadCampaigns: () => Promise<void>;
}

/** Вкладка массового включения и паузы кампаний. */
export function BulkStateTab({
  meta,
  campaigns,
  campaignsLoading = false,
  campaignsHealth,
  onReloadCampaigns,
}: BulkStateTabProps) {
  const [selectedStateIds, setSelectedStateIds] = useState<number[]>([]);
  const [stateGroupFilter, setStateGroupFilter] = useState<string>("");
  const [stateBusy, setStateBusy] = useState(false);
  const [stateError, setStateError] = useState<string | null>(null);
  const [baselineErrorHidden, setBaselineErrorHidden] = useState(false);
  const [stateResult, setStateResult] =
    useState<BulkCampaignStateResponse | null>(null);

  const baseline = useCampaignVersions(selectedStateIds);

  const toggleStateSelection = (cid: number) => {
    setSelectedStateIds((prev) =>
      prev.includes(cid) ? prev.filter((id) => id !== cid) : [...prev, cid],
    );
  };

  const handleBulkState = async (action: "enable" | "disable") => {
    if (selectedStateIds.length === 0 || baseline.loading || baseline.error)
      return;
    setStateBusy(true);
    setStateError(null);
    setStateResult(null);
    try {
      const res = await api.bulkUpdateCampaignState(
        selectedStateIds,
        action,
        baseline.versions,
      );
      setStateResult(res);
      baseline.reload();
      void onReloadCampaigns();
    } catch (err) {
      setStateError(
        err instanceof Error
          ? err.message
          : "Не удалось обновить статусы кампаний",
      );
    } finally {
      setStateBusy(false);
    }
  };

  useEffect(() => {
    setBaselineErrorHidden(false);
  }, [baseline.error]);

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <p className="eyebrow">Статус</p>
          <h2 className="page-title">Включение и пауза кампаний</h2>
          <p className="muted-copy">
            Выберите кампании вручную, по группе или с ошибками Health и
            переведите в активные или на паузу.
          </p>
        </div>
      </div>

      <div className="btn-row" style={{ marginBottom: "0.875rem" }}>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => setSelectedStateIds(campaigns.map((c) => c.id))}
        >
          Выбрать все ({campaigns.length})
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() =>
            setSelectedStateIds(
              campaigns
                .filter(
                  (c) => campaignsHealth[String(c.id)]?.status === "error",
                )
                .map((c) => c.id),
            )
          }
        >
          С ошибками Health
        </button>
        <SearchableSelect
          aria-label="Выбрать кампании по группе"
          value={stateGroupFilter}
          onValueChange={(value) => {
            const gid = value;
            setStateGroupFilter(gid);
            if (gid) {
              setSelectedStateIds(
                campaigns
                  .filter((c) => String(c.group_id ?? "") === gid)
                  .map((c) => c.id),
              );
            }
          }}
        >
          <option value="">По группе…</option>
          {meta?.groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </SearchableSelect>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => setSelectedStateIds([])}
        >
          Сбросить
        </button>
      </div>

      {campaignsLoading ? (
        <p className="empty-state">Загрузка кампаний…</p>
      ) : campaigns.length === 0 ? (
        <p className="empty-state">Список кампаний пуст.</p>
      ) : (
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th style={{ width: "3rem" }}></th>
              <th>Кампания</th>
              <th>Группа</th>
              <th>Статус</th>
              <th>Health</th>
            </tr>
          </thead>
          <tbody>
            {campaigns.map((c) => {
              const checked = selectedStateIds.includes(c.id);
              const h = campaignsHealth[String(c.id)];
              return (
                <tr
                  key={c.id}
                  className="row-selectable"
                  aria-selected={checked}
                  onClick={() => toggleStateSelection(c.id)}
                >
                  <td>
                    <input
                      type="checkbox"
                      checked={checked}
                      aria-label={`Выбрать кампанию ${c.name}`}
                      onChange={() => toggleStateSelection(c.id)}
                      onClick={(e) => e.stopPropagation()}
                    />
                  </td>
                  <td>
                    <span className="mono-id">#{c.id}</span> · {c.name}
                  </td>
                  <td>{c.group || "—"}</td>
                  <td>
                    <span
                      className={`status-badge ${
                        c.state === "disabled"
                          ? "status-warning"
                          : "status-success"
                      }`}
                    >
                      {entityStateLabel(c.state)}
                    </span>
                  </td>
                  <td>
                    {h ? (
                      <span
                        className={`status-badge ${
                          h.status === "ok"
                            ? "status-success"
                            : h.status === "warning"
                              ? "status-warning"
                              : "status-danger"
                        }`}
                      >
                        {healthStatusLabel(h.status, h.issues.length)}
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      )}

      <div className="btn-row" style={{ marginTop: "1rem" }}>
        <button
          type="button"
          className="btn btn-primary"
          disabled={
            stateBusy ||
            campaignsLoading ||
            baseline.loading ||
            Boolean(baseline.error) ||
            selectedStateIds.length === 0
          }
          onClick={() => void handleBulkState("enable")}
        >
          Включить ({selectedStateIds.length})
        </button>
        <button
          type="button"
          className="btn btn-danger"
          disabled={
            stateBusy ||
            campaignsLoading ||
            baseline.loading ||
            Boolean(baseline.error) ||
            selectedStateIds.length === 0
          }
          onClick={() => void handleBulkState("disable")}
        >
          На паузу ({selectedStateIds.length})
        </button>
      </div>

      {(baseline.error || stateError) && (
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={stateBusy || baseline.loading}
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
      {stateError && (
        <FlashAlert
          variant="danger"
          message={stateError}
          onDismiss={() => setStateError(null)}
          style={{ marginTop: "0.875rem" }}
        />
      )}
      {stateResult && (
        <FlashAlert
          variant="success"
          message={`Статус (${stateResult.action}): успешно ${stateResult.succeeded} из ${stateResult.total} (ошибок: ${stateResult.failed})`}
          onDismiss={() => setStateResult(null)}
          style={{ marginTop: "0.875rem" }}
        />
      )}
    </section>
  );
}

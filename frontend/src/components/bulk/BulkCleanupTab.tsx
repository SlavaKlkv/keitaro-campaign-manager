import { useEffect, useState } from "react";
import { api } from "../../api/client";
import { useConfirmDialog } from "../../hooks/useConfirmDialog";
import { FlashAlert } from "../FlashAlert";
import type {
  BulkCampaignCleanupApplyResponse,
  BulkCampaignCleanupPreviewResponse,
  MetaResponse,
} from "../../types";

interface BulkCleanupTabProps {
  meta: MetaResponse | null;
  onReloadCampaigns: () => Promise<void>;
}

/** Вкладка массовой очистки тестовых кампаний по префиксу имени. */
export function BulkCleanupTab({
  meta,
  onReloadCampaigns,
}: BulkCleanupTabProps) {
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const [cleanupPrefix, setCleanupPrefix] = useState<string>("test_");
  const [cleanupSelectedIds, setCleanupSelectedIds] = useState<number[]>([]);
  const [cleanupBusy, setCleanupBusy] = useState(false);
  const [cleanupError, setCleanupError] = useState<string | null>(null);
  const [rawPreview, setCleanupPreview] =
    useState<BulkCampaignCleanupPreviewResponse | null>(null);
  const [cleanupResult, setCleanupResult] =
    useState<BulkCampaignCleanupApplyResponse | null>(null);

  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const requestKey = JSON.stringify([cleanupPrefix]);
  const cleanupPreview = previewKey === requestKey ? rawPreview : null;

  useEffect(() => {
    if (meta?.campaign_name_prefix && cleanupPrefix === "test_") {
      setCleanupPrefix(meta.campaign_name_prefix);
    }
  }, [meta, cleanupPrefix]);

  const handlePreviewCleanup = async () => {
    setCleanupBusy(true);
    setCleanupError(null);
    setCleanupPreview(null);
    setCleanupResult(null);
    try {
      const res = await api.previewBulkCleanup(cleanupPrefix.trim());
      setCleanupPreview(res);
      setPreviewKey(requestKey);
      setCleanupSelectedIds(res.matched_campaigns.map((c) => c.campaign_id));
    } catch (err) {
      setCleanupError(
        err instanceof Error
          ? err.message
          : "Ошибка поиска кампаний для удаления",
      );
    } finally {
      setCleanupBusy(false);
    }
  };

  const handleApplyCleanup = async () => {
    if (!cleanupPreview) return;
    if (cleanupSelectedIds.length === 0) return;
    const ok = await confirm({
      title: "Удалить кампании?",
      message: `Удалить ${cleanupSelectedIds.length} кампаний с префиксом «${cleanupPrefix.trim()}» из Keitaro?`,
      confirmLabel: "Удалить",
      variant: "danger",
    });
    if (!ok) {
      return;
    }
    setCleanupBusy(true);
    setCleanupError(null);
    try {
      const res = await api.applyBulkCleanup(
        cleanupPrefix.trim(),
        cleanupSelectedIds,
        cleanupPreview.versions,
      );
      setCleanupResult(res);
      setCleanupPreview(null);
      void onReloadCampaigns();
    } catch (err) {
      setCleanupError(
        err instanceof Error ? err.message : "Ошибка массового удаления",
      );
    } finally {
      setCleanupBusy(false);
    }
  };

  return (
    <section className="card">
      {confirmDialog}
      <div className="card-head">
        <div>
          <p className="eyebrow">Обслуживание</p>
          <h2 className="page-title">Удаление тестовых кампаний</h2>
          <p className="muted-copy">
            Находит кампании, чьё имя начинается с указанного префикса,
            показывает список перед удалением и удаляет только выбранные.
          </p>
        </div>
      </div>

      <div className="form-grid">
        <div className="field field-span-2">
          <label htmlFor="cleanup-prefix">Префикс имени кампаний</label>
          <input
            id="cleanup-prefix"
            type="text"
            value={cleanupPrefix}
            onChange={(e) => setCleanupPrefix(e.target.value)}
            placeholder="test_"
          />
        </div>
      </div>

      <div className="btn-row" style={{ marginTop: "1rem" }}>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={cleanupBusy || !cleanupPrefix.trim()}
          onClick={() => void handlePreviewCleanup()}
        >
          {cleanupBusy ? "Поиск…" : "Найти по префиксу"}
        </button>
        {cleanupPreview && cleanupSelectedIds.length > 0 && (
          <button
            type="button"
            className="btn btn-danger"
            disabled={cleanupBusy}
            onClick={() => void handleApplyCleanup()}
          >
            Удалить выбранные ({cleanupSelectedIds.length})
          </button>
        )}
      </div>

      {cleanupError && (
        <FlashAlert
          variant="danger"
          message={cleanupError}
          onDismiss={() => setCleanupError(null)}
          style={{ marginTop: "0.875rem" }}
        />
      )}

      {cleanupPreview && (
        <div className="stack" style={{ marginTop: "1rem" }}>
          {cleanupPreview.matched_campaigns.length === 0 ? (
            <p className="muted-copy">
              Кампаний с префиксом «{cleanupPreview.prefix}» не найдено.
            </p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th style={{ width: "3rem" }}></th>
                    <th>Кампания</th>
                    <th>Группа</th>
                    <th>Статус</th>
                  </tr>
                </thead>
                <tbody>
                  {cleanupPreview.matched_campaigns.map((c) => {
                    const checked = cleanupSelectedIds.includes(c.campaign_id);
                    return (
                      <tr key={c.campaign_id}>
                        <td>
                          <input
                            type="checkbox"
                            checked={checked}
                            aria-label={`Удалить ${c.campaign_name}`}
                            onChange={() =>
                              setCleanupSelectedIds((prev) =>
                                prev.includes(c.campaign_id)
                                  ? prev.filter((id) => id !== c.campaign_id)
                                  : [...prev, c.campaign_id],
                              )
                            }
                          />
                        </td>
                        <td>
                          #{c.campaign_id} · {c.campaign_name}
                        </td>
                        <td>{c.group || "—"}</td>
                        <td>{c.state || "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {cleanupResult && (
        <FlashAlert
          variant="success"
          message={`Удалено кампаний: ${cleanupResult.succeeded} из ${cleanupResult.total} (ошибок: ${cleanupResult.failed}).`}
          onDismiss={() => setCleanupResult(null)}
          style={{ marginTop: "1rem" }}
        />
      )}
    </section>
  );
}

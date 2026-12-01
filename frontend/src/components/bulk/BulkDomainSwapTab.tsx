import { SearchableSelect } from "../Autocomplete";
import { useEffect, useState } from "react";
import { api } from "../../api/client";
import { FlashAlert } from "../FlashAlert";
import type {
  BulkDomainSwapApplyResponse,
  BulkDomainSwapPreviewResponse,
  MetaResponse,
} from "../../types";

interface BulkDomainSwapTabProps {
  meta: MetaResponse | null;
  onReloadCampaigns: () => Promise<void>;
}

/** Вкладка массовой замены паркованного домена у кампаний. */
export function BulkDomainSwapTab({
  meta,
  onReloadCampaigns,
}: BulkDomainSwapTabProps) {
  const [srcDomainId, setSrcDomainId] = useState<string>("");
  const [dstDomainId, setDstDomainId] = useState<string>("");
  const [domainBusy, setDomainBusy] = useState(false);
  const [domainError, setDomainError] = useState<string | null>(null);
  const [rawPreview, setDomainPreview] =
    useState<BulkDomainSwapPreviewResponse | null>(null);
  const [domainResult, setDomainResult] =
    useState<BulkDomainSwapApplyResponse | null>(null);

  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const requestKey = JSON.stringify([srcDomainId, dstDomainId]);
  const domainPreview = previewKey === requestKey ? rawPreview : null;

  useEffect(() => {
    if (!meta) return;
    if (!srcDomainId && meta.domains.length > 0) {
      setSrcDomainId(String(meta.domains[0].id));
    }
    if (!dstDomainId && meta.domains.length > 1) {
      setDstDomainId(String(meta.domains[1].id));
    } else if (!dstDomainId && meta.domains.length > 0) {
      setDstDomainId(String(meta.domains[0].id));
    }
  }, [meta, srcDomainId, dstDomainId]);

  const handlePreviewDomainSwap = async () => {
    setDomainBusy(true);
    setDomainError(null);
    setDomainPreview(null);
    setDomainResult(null);
    try {
      const res = await api.previewBulkDomainSwap({
        source_domain_id: Number(srcDomainId),
        target_domain_id: Number(dstDomainId),
      });
      setDomainPreview(res);
      setPreviewKey(requestKey);
    } catch (err) {
      setDomainError(
        err instanceof Error
          ? err.message
          : "Ошибка предпросмотра смены домена",
      );
    } finally {
      setDomainBusy(false);
    }
  };

  const handleApplyDomainSwap = async () => {
    if (!domainPreview) return;
    setDomainBusy(true);
    setDomainError(null);
    try {
      const res = await api.applyBulkDomainSwap({
        expected_versions: domainPreview?.versions,
        source_domain_id: Number(srcDomainId),
        target_domain_id: Number(dstDomainId),
      });
      setDomainResult(res);
      setDomainPreview(null);
      void onReloadCampaigns();
    } catch (err) {
      setDomainError(
        err instanceof Error ? err.message : "Ошибка применения смены домена",
      );
    } finally {
      setDomainBusy(false);
    }
  };

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <p className="eyebrow">Домен</p>
          <h2 className="page-title">Смена домена кампаний</h2>
          <p className="muted-copy">
            Переключает все кампании со старого или забаненного домена на новый.
          </p>
        </div>
      </div>

      <div className="form-grid">
        <div className="field">
          <label htmlFor="swap-src-domain">Исходный домен</label>
          <SearchableSelect
            id="swap-src-domain"
            value={srcDomainId}
            onValueChange={(value) => setSrcDomainId(value)}
            disabled={!meta}
          >
            {meta?.domains.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} (#{d.id})
              </option>
            ))}
          </SearchableSelect>
        </div>

        <div className="field">
          <label htmlFor="swap-dst-domain">Целевой домен</label>
          <SearchableSelect
            id="swap-dst-domain"
            value={dstDomainId}
            onValueChange={(value) => setDstDomainId(value)}
            disabled={!meta}
          >
            {meta?.domains.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} (#{d.id})
              </option>
            ))}
          </SearchableSelect>
        </div>
      </div>

      <div className="btn-row" style={{ marginTop: "1rem" }}>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={domainBusy || !srcDomainId || !dstDomainId}
          onClick={() => void handlePreviewDomainSwap()}
        >
          {domainBusy ? "Расчёт…" : "Предпросмотр"}
        </button>
        {domainPreview && domainPreview.affected_campaigns.length > 0 && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={domainBusy}
            onClick={() => void handleApplyDomainSwap()}
          >
            Заменить домен ({domainPreview.affected_campaigns.length} камп.)
          </button>
        )}
      </div>

      {domainError && (
        <FlashAlert
          variant="danger"
          message={domainError}
          onDismiss={() => setDomainError(null)}
          style={{ marginTop: "0.875rem" }}
        />
      )}

      {domainPreview && (
        <div className="stack" style={{ marginTop: "1rem" }}>
          {domainPreview.affected_campaigns.length === 0 ? (
            <p className="muted-copy">
              Кампаний на выбранном домене не найдено.
            </p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Кампания</th>
                    <th>Старый домен</th>
                    <th>Новый домен</th>
                  </tr>
                </thead>
                <tbody>
                  {domainPreview.affected_campaigns.map((item) => (
                    <tr key={item.campaign_id}>
                      <td>
                        #{item.campaign_id} · {item.campaign_name}
                      </td>
                      <td>{item.old_domain_name || "—"}</td>
                      <td>
                        <strong>{item.new_domain_name}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {domainResult && (
        <FlashAlert
          variant="success"
          message={`Домен заменён у ${domainResult.succeeded} из ${domainResult.total} кампаний (ошибок: ${domainResult.failed}).`}
          onDismiss={() => setDomainResult(null)}
          style={{ marginTop: "1rem" }}
        />
      )}
    </section>
  );
}

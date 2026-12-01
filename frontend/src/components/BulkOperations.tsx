import { useCallback, useEffect, useState } from "react";
import { api } from "../api/client";
import type {
  CampaignHealthSummary,
  CampaignSummary,
  HealthNotifyResponse,
  MetaResponse,
} from "../types";
import { FlashAlert } from "./FlashAlert";
import { BulkDiffTab } from "./bulk/BulkDiffTab";
import { BulkDomainSwapTab } from "./bulk/BulkDomainSwapTab";
import { BulkOfferInspectorTab } from "./bulk/BulkOfferInspectorTab";
import { BulkOfferReplaceTab } from "./bulk/BulkOfferReplaceTab";
import { BulkStateTab } from "./bulk/BulkStateTab";
import { BulkStreamUpdateTab } from "./bulk/BulkStreamUpdateTab";

type OperationsTab =
  | "replace"
  | "state"
  | "domain"
  | "stream_update"
  | "diff"
  | "inspector";

const OPERATIONS_TABS: readonly [OperationsTab, string][] = [
  ["replace", "Замена оффера"],
  ["state", "Статус"],
  ["domain", "Домен"],
  ["stream_update", "Фильтры и URL"],
  ["diff", "Сравнение"],
  ["inspector", "Использование"],
];

interface BulkOperationsProps {
  meta: MetaResponse | null;
  onOpenInEditor: (campaignId: number) => void;
}

/** Пакетные операции над существующими кампаниями, потоками и офферами. */
export function BulkOperations({ meta, onOpenInEditor }: BulkOperationsProps) {
  const [opsTab, setOpsTab] = useState<OperationsTab>("replace");
  const [campaigns, setCampaigns] = useState<CampaignSummary[]>([]);
  const [campaignsHealth, setCampaignsHealth] = useState<
    Record<string, CampaignHealthSummary>
  >({});
  // true с первого кадра: иначе вкладка «Статус» вспыхивает пустым thead.
  const [campaignsLoading, setCampaignsLoading] = useState(true);
  const [replaceSourceOfferId, setReplaceSourceOfferId] = useState<string>("");

  const [exportBusy, setExportBusy] = useState(false);
  const [notifyBusy, setNotifyBusy] = useState(false);
  const [notifyResult, setNotifyResult] = useState<HealthNotifyResponse | null>(
    null
  );
  const [globalOpsError, setGlobalOpsError] = useState<string | null>(null);

  const loadCampaigns = useCallback(async () => {
    try {
      const [list, healthMap] = await Promise.all([
        api.listCampaigns(),
        api.getCampaignsHealth().catch(() => ({})),
      ]);
      setCampaigns(list);
      setCampaignsHealth(healthMap);
    } catch {
      /* Список подгрузится позже при наличии подключения */
    } finally {
      setCampaignsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCampaigns();
  }, [loadCampaigns]);

  useEffect(() => {
    if (!meta) return;
    if (!replaceSourceOfferId && meta.offers.length > 0) {
      setReplaceSourceOfferId(String(meta.offers[0].id));
    }
  }, [meta, replaceSourceOfferId]);

  const handleExportConfigs = async (format: "json" | "csv") => {
    setExportBusy(true);
    setGlobalOpsError(null);
    try {
      await api.exportCampaigns(format);
    } catch (err) {
      setGlobalOpsError(
        err instanceof Error
          ? err.message
          : "Не удалось экспортировать конфигурации"
      );
    } finally {
      setExportBusy(false);
    }
  };

  const handleNotifyHealth = async () => {
    setNotifyBusy(true);
    setGlobalOpsError(null);
    setNotifyResult(null);
    try {
      const res = await api.notifyHealth();
      setNotifyResult(res);
    } catch (err) {
      setGlobalOpsError(
        err instanceof Error ? err.message : "Не удалось отправить Health-отчёт"
      );
    } finally {
      setNotifyBusy(false);
    }
  };

  return (
    <div className="stack">
      <section className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">Бэкап и мониторинг</p>
            <p className="muted-copy">
              Выгрузите текущие конфигурации кампаний и потоков перед пакетными
              правками или отправьте Health-отчёт.
            </p>
          </div>
          <div className="btn-row">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={exportBusy}
              onClick={() => void handleExportConfigs("json")}
            >
              Экспорт JSON
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={exportBusy}
              onClick={() => void handleExportConfigs("csv")}
            >
              Экспорт CSV
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={notifyBusy}
              onClick={() => void handleNotifyHealth()}
            >
              {notifyBusy ? "Проверка…" : "Отправить Health-отчёт"}
            </button>
          </div>
        </div>
        {globalOpsError && (
          <FlashAlert
            variant="danger"
            message={globalOpsError}
            onDismiss={() => setGlobalOpsError(null)}
            style={{ marginTop: "0.75rem" }}
          />
        )}
        {notifyResult && (
          <FlashAlert
            variant="success"
            dismissKey={`notify-${notifyResult.checked_campaigns}-${notifyResult.unhealthy_campaigns}`}
            message={
              <>
                Проверено кампаний:{" "}
                <strong>{notifyResult.checked_campaigns}</strong> · С
                проблемами: <strong>{notifyResult.unhealthy_campaigns}</strong>{" "}
                · Каналы:{" "}
                {notifyResult.delivered_channels.length > 0
                  ? notifyResult.delivered_channels.join(", ")
                  : "webhook/telegram не настроены (локальный отчёт)"}
                {notifyResult.errors.length > 0 &&
                  ` · Ошибки: ${notifyResult.errors.join("; ")}`}
              </>
            }
            onDismiss={() => setNotifyResult(null)}
            style={{ marginTop: "0.75rem" }}
          />
        )}
      </section>

      <div
        className="nav-tabs nav-tabs-scroll"
        role="tablist"
        aria-label="Пакетные операции"
      >
        {OPERATIONS_TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={opsTab === key}
            className={`nav-tab ${opsTab === key ? "active" : ""}`}
            onClick={() => setOpsTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {opsTab === "replace" && (
        <BulkOfferReplaceTab
          meta={meta}
          sourceOfferId={replaceSourceOfferId}
          onSourceOfferIdChange={setReplaceSourceOfferId}
        />
      )}
      {opsTab === "state" && (
        <BulkStateTab
          meta={meta}
          campaigns={campaigns}
          campaignsLoading={campaignsLoading}
          campaignsHealth={campaignsHealth}
          onReloadCampaigns={loadCampaigns}
        />
      )}
      {opsTab === "domain" && (
        <BulkDomainSwapTab meta={meta} onReloadCampaigns={loadCampaigns} />
      )}
      {opsTab === "stream_update" && (
        <BulkStreamUpdateTab campaigns={campaigns} />
      )}
      {opsTab === "diff" && <BulkDiffTab campaigns={campaigns} />}
      {opsTab === "inspector" && (
        <BulkOfferInspectorTab
          meta={meta}
          onOpenInEditor={onOpenInEditor}
          onOpenInReplace={(offerId) => {
            setReplaceSourceOfferId(offerId);
            setOpsTab("replace");
          }}
        />
      )}
    </div>
  );
}

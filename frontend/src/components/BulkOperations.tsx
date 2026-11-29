import { useCallback, useEffect, useState } from "react";
import { api } from "../api/client";
import type {
  CampaignHealthSummary,
  CampaignSummary,
  HealthNotifyResponse,
  MetaResponse,
} from "../types";
import { BulkCleanupTab } from "./bulk/BulkCleanupTab";
import { BulkCloneTab } from "./bulk/BulkCloneTab";
import { BulkCreateTab } from "./bulk/BulkCreateTab";
import { BulkDiffTab } from "./bulk/BulkDiffTab";
import { BulkDomainSwapTab } from "./bulk/BulkDomainSwapTab";
import { BulkOfferInspectorTab } from "./bulk/BulkOfferInspectorTab";
import { BulkOfferReplaceTab } from "./bulk/BulkOfferReplaceTab";
import { BulkStateTab } from "./bulk/BulkStateTab";
import { BulkStreamUpdateTab } from "./bulk/BulkStreamUpdateTab";

type BulkTab =
  | "create"
  | "clone"
  | "replace"
  | "state"
  | "domain"
  | "diff"
  | "stream_update"
  | "inspector"
  | "cleanup";

const BULK_TABS: readonly [BulkTab, string][] = [
  ["create", "Bulk Create"],
  ["clone", "Clone to GEOs"],
  ["replace", "Замена оффера"],
  ["state", "Статус кампаний"],
  ["domain", "Смена домена"],
  ["diff", "Сравнение (Diff)"],
  ["stream_update", "Фильтры / URL"],
  ["inspector", "Инспектор оффера"],
  ["cleanup", "Уборка тестовых"],
];

interface BulkOperationsProps {
  meta: MetaResponse | null;
  onOpenInEditor: (campaignId: number) => void;
}

/** Массовые операции для байеров: Bulk Create, Clone, Offer Replace, State, Domain Swap, Inspector, Cleanup. */
export function BulkOperations({ meta, onOpenInEditor }: BulkOperationsProps) {
  const [bulkTab, setBulkTab] = useState<BulkTab>("create");
  const [campaigns, setCampaigns] = useState<CampaignSummary[]>([]);
  const [campaignsHealth, setCampaignsHealth] = useState<
    Record<string, CampaignHealthSummary>
  >({});
  const [replaceSourceOfferId, setReplaceSourceOfferId] = useState<string>("");

  const [exportBusy, setExportBusy] = useState(false);
  const [notifyBusy, setNotifyBusy] = useState(false);
  const [notifyResult, setNotifyResult] = useState<HealthNotifyResponse | null>(
    null
  );
  const [globalBulkError, setGlobalBulkError] = useState<string | null>(null);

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
    setGlobalBulkError(null);
    try {
      await api.exportCampaigns(format);
    } catch (err) {
      setGlobalBulkError(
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
    setGlobalBulkError(null);
    setNotifyResult(null);
    try {
      const res = await api.notifyHealth();
      setNotifyResult(res);
    } catch (err) {
      setGlobalBulkError(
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
              Выгрузите текущие конфигурации кампаний и потоков перед массовыми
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
        {globalBulkError && (
          <div
            className="alert alert-danger"
            style={{ marginTop: "0.75rem" }}
            role="alert"
          >
            {globalBulkError}
          </div>
        )}
        {notifyResult && (
          <div
            className="alert alert-success"
            style={{ marginTop: "0.75rem" }}
            role="status"
          >
            Проверено кампаний:{" "}
            <strong>{notifyResult.checked_campaigns}</strong> · С проблемами:{" "}
            <strong>{notifyResult.unhealthy_campaigns}</strong> · Каналы:{" "}
            {notifyResult.delivered_channels.length > 0
              ? notifyResult.delivered_channels.join(", ")
              : "webhook/telegram не настроены (локальный отчёт)"}
            {notifyResult.errors.length > 0 &&
              ` · Ошибки: ${notifyResult.errors.join("; ")}`}
          </div>
        )}
      </section>

      <div
        className="nav-tabs nav-tabs-scroll"
        role="tablist"
        aria-label="Инструменты массовых операций"
      >
        {BULK_TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={bulkTab === key}
            className={`nav-tab ${bulkTab === key ? "active" : ""}`}
            onClick={() => setBulkTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {bulkTab === "create" && (
        <BulkCreateTab
          meta={meta}
          onOpenInEditor={onOpenInEditor}
          onReloadCampaigns={loadCampaigns}
        />
      )}
      {bulkTab === "clone" && (
        <BulkCloneTab
          campaigns={campaigns}
          onOpenInEditor={onOpenInEditor}
          onReloadCampaigns={loadCampaigns}
        />
      )}
      {bulkTab === "replace" && (
        <BulkOfferReplaceTab
          meta={meta}
          sourceOfferId={replaceSourceOfferId}
          onSourceOfferIdChange={setReplaceSourceOfferId}
        />
      )}
      {bulkTab === "state" && (
        <BulkStateTab
          meta={meta}
          campaigns={campaigns}
          campaignsHealth={campaignsHealth}
          onReloadCampaigns={loadCampaigns}
        />
      )}
      {bulkTab === "domain" && (
        <BulkDomainSwapTab meta={meta} onReloadCampaigns={loadCampaigns} />
      )}
      {bulkTab === "diff" && <BulkDiffTab campaigns={campaigns} />}
      {bulkTab === "stream_update" && (
        <BulkStreamUpdateTab campaigns={campaigns} />
      )}
      {bulkTab === "inspector" && (
        <BulkOfferInspectorTab
          meta={meta}
          onOpenInEditor={onOpenInEditor}
          onOpenInReplace={(offerId) => {
            setReplaceSourceOfferId(offerId);
            setBulkTab("replace");
          }}
        />
      )}
      {bulkTab === "cleanup" && (
        <BulkCleanupTab meta={meta} onReloadCampaigns={loadCampaigns} />
      )}
    </div>
  );
}

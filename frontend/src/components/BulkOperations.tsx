import {
  useCallback,
  useEffect,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { api } from "../api/client";
import type {
  BulkCampaignCleanupApplyResponse,
  BulkCampaignCleanupPreviewResponse,
  BulkCampaignCreateItem,
  BulkCampaignCreateResponse,
  BulkCampaignStateResponse,
  BulkDomainSwapApplyResponse,
  BulkDomainSwapPreviewResponse,
  BulkOfferReplaceApplyResponse,
  BulkOfferReplacePreviewResponse,
  BulkStreamUpdateApplyResponse,
  BulkStreamUpdatePreviewResponse,
  CampaignDiffAlignResponse,
  CampaignDiffResponse,
  CampaignHealthSummary,
  CampaignSummary,
  CloneGeosResponse,
  HealthNotifyResponse,
  MetaResponse,
  OfferUsageResponse,
} from "../types";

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

interface BulkOperationsProps {
  meta: MetaResponse | null;
  onOpenInEditor: (campaignId: number) => void;
}

function parseBulkLines(raw: string): {
  items: BulkCampaignCreateItem[];
  error: string | null;
} {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return { items: [], error: "Введите хотя бы одну строку: Название, GEO, Offer ID" };
  }

  const items: BulkCampaignCreateItem[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const parts = lines[i].split(/[;,|\t]/).map((p) => p.trim());
    if (parts.length < 3) {
      return {
        items: [],
        error: `Строка ${i + 1}: ожидается формат «Название, GEO, Offer ID»`,
      };
    }
    const [name, rawGeo, rawOfferId, alias] = parts;
    const geo = rawGeo.toUpperCase();
    const offerId = Number(rawOfferId);
    if (!name) {
      return { items: [], error: `Строка ${i + 1}: пустое название кампании` };
    }
    if (!/^[A-Z]{2}$/.test(geo)) {
      return {
        items: [],
        error: `Строка ${i + 1}: некорректный GEO '${rawGeo}' (нужно 2 латинские буквы)`,
      };
    }
    if (!Number.isInteger(offerId) || offerId <= 0) {
      return {
        items: [],
        error: `Строка ${i + 1}: некорректный Offer ID '${rawOfferId}'`,
      };
    }
    items.push({
      name,
      country_code: geo,
      offer_id: offerId,
      alias: alias || null,
    });
  }
  return { items, error: null };
}

/** Массовые операции для байеров: Bulk Create, Clone, Offer Replace, State, Domain Swap, Inspector, Cleanup. */
export function BulkOperations({ meta, onOpenInEditor }: BulkOperationsProps) {
  const [bulkTab, setBulkTab] = useState<BulkTab>("create");
  const [campaigns, setCampaigns] = useState<CampaignSummary[]>([]);
  const [campaignsHealth, setCampaignsHealth] = useState<
    Record<string, CampaignHealthSummary>
  >({});

  // --- 1. Bulk Create ---
  const [bulkText, setBulkText] = useState(
    "Offer_Test_DE, DE, 18004\nOffer_Test_ES, ES, 18005"
  );
  const [domainId, setDomainId] = useState<string>("");
  const [groupId, setGroupId] = useState<string>("");
  const [trafficSourceId, setTrafficSourceId] = useState<string>("");
  const [bulkSubmitting, setBulkSubmitting] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkResult, setBulkResult] =
    useState<BulkCampaignCreateResponse | null>(null);

  // --- 2. Clone to GEOs ---
  const [cloneCampaignId, setCloneCampaignId] = useState<string>("");
  const [cloneGeosRaw, setCloneGeosRaw] = useState("DE, FR, ES");
  const [cloneSubmitting, setCloneSubmitting] = useState(false);
  const [cloneError, setCloneError] = useState<string | null>(null);
  const [cloneResult, setCloneResult] = useState<CloneGeosResponse | null>(null);

  // --- 3. Bulk Offer Replace ---
  const [sourceOfferId, setSourceOfferId] = useState<string>("");
  const [replaceMode, setReplaceMode] = useState<"replace" | "disable">(
    "replace"
  );
  const [targetOfferId, setTargetOfferId] = useState<string>("");
  const [replaceLoading, setReplaceLoading] = useState(false);
  const [replaceError, setReplaceError] = useState<string | null>(null);
  const [replacePreview, setReplacePreview] =
    useState<BulkOfferReplacePreviewResponse | null>(null);
  const [replaceApplyResult, setReplaceApplyResult] =
    useState<BulkOfferReplaceApplyResponse | null>(null);

  // --- 4. Массовое включение/пауза ---
  const [selectedStateIds, setSelectedStateIds] = useState<number[]>([]);
  const [stateGroupFilter, setStateGroupFilter] = useState<string>("");
  const [stateBusy, setStateBusy] = useState(false);
  const [stateError, setStateError] = useState<string | null>(null);
  const [stateResult, setStateResult] =
    useState<BulkCampaignStateResponse | null>(null);

  // --- 5. Массовая замена домена (Bulk Domain Swap) ---
  const [srcDomainId, setSrcDomainId] = useState<string>("");
  const [dstDomainId, setDstDomainId] = useState<string>("");
  const [domainBusy, setDomainBusy] = useState(false);
  const [domainError, setDomainError] = useState<string | null>(null);
  const [domainPreview, setDomainPreview] =
    useState<BulkDomainSwapPreviewResponse | null>(null);
  const [domainResult, setDomainResult] =
    useState<BulkDomainSwapApplyResponse | null>(null);

  // --- 6. Инспектор оффера ---
  const [inspectOfferId, setInspectOfferId] = useState<string>("");
  const [inspectBusy, setInspectBusy] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [inspectResult, setInspectResult] = useState<OfferUsageResponse | null>(
    null
  );

  // --- 7. Массовая уборка тестовых кампаний ---
  const [cleanupPrefix, setCleanupPrefix] = useState<string>("test_");
  const [cleanupSelectedIds, setCleanupSelectedIds] = useState<number[]>([]);
  const [cleanupBusy, setCleanupBusy] = useState(false);
  const [cleanupError, setCleanupError] = useState<string | null>(null);
  const [cleanupPreview, setCleanupPreview] =
    useState<BulkCampaignCleanupPreviewResponse | null>(null);
  const [cleanupResult, setCleanupResult] =
    useState<BulkCampaignCleanupApplyResponse | null>(null);

  // --- 8. Сравнение кампаний (Diff / Align) ---
  const [diffRefId, setDiffRefId] = useState<string>("");
  const [diffTargetIds, setDiffTargetIds] = useState<number[]>([]);
  const [diffBusy, setDiffBusy] = useState(false);
  const [diffError, setDiffError] = useState<string | null>(null);
  const [diffResult, setDiffResult] = useState<CampaignDiffResponse | null>(
    null
  );
  const [alignResult, setAlignResult] =
    useState<CampaignDiffAlignResponse | null>(null);

  // --- 9. Массовое обновление фильтров GEO и Redirect URL ---
  const [streamUpdIds, setStreamUpdIds] = useState<number[]>([]);
  const [streamUpdUrl, setStreamUpdUrl] = useState<string>("");
  const [streamUpdAddGeos, setStreamUpdAddGeos] = useState<string>("");
  const [streamUpdRemoveGeos, setStreamUpdRemoveGeos] = useState<string>("");
  const [streamUpdBusy, setStreamUpdBusy] = useState(false);
  const [streamUpdError, setStreamUpdError] = useState<string | null>(null);
  const [streamUpdPreview, setStreamUpdPreview] =
    useState<BulkStreamUpdatePreviewResponse | null>(null);
  const [streamUpdResult, setStreamUpdResult] =
    useState<BulkStreamUpdateApplyResponse | null>(null);

  // --- Экспорт и Health-отчёт ---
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
      setCloneCampaignId((prev) =>
        prev && list.some((c) => String(c.id) === prev)
          ? prev
          : list.length > 0
            ? String(list[0].id)
            : ""
      );
      setDiffRefId((prev) =>
        prev && list.some((c) => String(c.id) === prev)
          ? prev
          : list.length > 0
            ? String(list[0].id)
            : ""
      );
    } catch {
      /* Список подгрузится позже при наличии подключения */
    }
  }, []);

  useEffect(() => {
    void loadCampaigns();
  }, [loadCampaigns]);

  useEffect(() => {
    if (!meta) return;
    if (!domainId && meta.defaults.domain_id) {
      setDomainId(String(meta.defaults.domain_id));
    }
    if (!groupId && meta.defaults.group_id) {
      setGroupId(String(meta.defaults.group_id));
    }
    if (!trafficSourceId && meta.defaults.traffic_source_id) {
      setTrafficSourceId(String(meta.defaults.traffic_source_id));
    }
    if (!sourceOfferId && meta.offers.length > 0) {
      setSourceOfferId(String(meta.offers[0].id));
    }
    if (!targetOfferId && meta.offers.length > 1) {
      setTargetOfferId(String(meta.offers[1].id));
    }
    if (!inspectOfferId && meta.offers.length > 0) {
      setInspectOfferId(String(meta.offers[0].id));
    }
    if (!srcDomainId && meta.domains.length > 0) {
      setSrcDomainId(String(meta.domains[0].id));
    }
    if (!dstDomainId && meta.domains.length > 1) {
      setDstDomainId(String(meta.domains[1].id));
    } else if (!dstDomainId && meta.domains.length > 0) {
      setDstDomainId(String(meta.domains[0].id));
    }
    if (meta.campaign_name_prefix && cleanupPrefix === "test_") {
      setCleanupPrefix(meta.campaign_name_prefix);
    }
  }, [
    meta,
    domainId,
    groupId,
    trafficSourceId,
    sourceOfferId,
    targetOfferId,
    inspectOfferId,
    srcDomainId,
    dstDomainId,
    cleanupPrefix,
  ]);

  const handleBulkCreate = async (e: FormEvent) => {
    e.preventDefault();
    setBulkError(null);
    setBulkResult(null);

    const parsed = parseBulkLines(bulkText);
    if (parsed.error) {
      setBulkError(parsed.error);
      return;
    }

    setBulkSubmitting(true);
    try {
      const res = await api.bulkCreateCampaigns({
        domain_id: Number(domainId),
        group_id: Number(groupId),
        traffic_source_id: Number(trafficSourceId),
        items: parsed.items,
      });
      setBulkResult(res);
      void loadCampaigns();
    } catch (err) {
      setBulkError(
        err instanceof Error ? err.message : "Ошибка пакетного создания"
      );
    } finally {
      setBulkSubmitting(false);
    }
  };

  const handleCloneGeos = async (e: FormEvent) => {
    e.preventDefault();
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
      const res = await api.cloneCampaignToGeos(Number(cloneCampaignId), geos);
      setCloneResult(res);
      void loadCampaigns();
    } catch (err) {
      setCloneError(
        err instanceof Error ? err.message : "Ошибка клонирования на GEO"
      );
    } finally {
      setCloneSubmitting(false);
    }
  };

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
      setReplacePreview(res);
    } catch (err) {
      setReplaceError(
        err instanceof Error ? err.message : "Ошибка предпросмотра замены"
      );
    } finally {
      setReplaceLoading(false);
    }
  };

  const handleApplyReplace = async () => {
    setReplaceError(null);
    setReplaceLoading(true);
    try {
      const res = await api.applyBulkOfferReplace({
        source_offer_id: Number(sourceOfferId),
        target_offer_id:
          replaceMode === "replace" ? Number(targetOfferId) : null,
      });
      setReplaceApplyResult(res);
      setReplacePreview(null);
    } catch (err) {
      setReplaceError(
        err instanceof Error ? err.message : "Ошибка применения массовой замены"
      );
    } finally {
      setReplaceLoading(false);
    }
  };

  const toggleStateSelection = (cid: number) => {
    setSelectedStateIds((prev) =>
      prev.includes(cid) ? prev.filter((id) => id !== cid) : [...prev, cid]
    );
  };

  const handleBulkState = async (action: "enable" | "disable") => {
    if (selectedStateIds.length === 0) return;
    setStateBusy(true);
    setStateError(null);
    setStateResult(null);
    try {
      const res = await api.bulkUpdateCampaignState(selectedStateIds, action);
      setStateResult(res);
      void loadCampaigns();
    } catch (err) {
      setStateError(
        err instanceof Error
          ? err.message
          : "Не удалось обновить статусы кампаний"
      );
    } finally {
      setStateBusy(false);
    }
  };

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
    } catch (err) {
      setDomainError(
        err instanceof Error ? err.message : "Ошибка предпросмотра смены домена"
      );
    } finally {
      setDomainBusy(false);
    }
  };

  const handleApplyDomainSwap = async () => {
    setDomainBusy(true);
    setDomainError(null);
    try {
      const res = await api.applyBulkDomainSwap({
        source_domain_id: Number(srcDomainId),
        target_domain_id: Number(dstDomainId),
      });
      setDomainResult(res);
      setDomainPreview(null);
      void loadCampaigns();
    } catch (err) {
      setDomainError(
        err instanceof Error ? err.message : "Ошибка применения смены домена"
      );
    } finally {
      setDomainBusy(false);
    }
  };

  const handleInspectOffer = async () => {
    if (!inspectOfferId) return;
    setInspectBusy(true);
    setInspectError(null);
    setInspectResult(null);
    try {
      const res = await api.getOfferUsage(Number(inspectOfferId));
      setInspectResult(res);
    } catch (err) {
      setInspectError(
        err instanceof Error ? err.message : "Не удалось проверить оффер"
      );
    } finally {
      setInspectBusy(false);
    }
  };

  const handlePreviewCleanup = async () => {
    setCleanupBusy(true);
    setCleanupError(null);
    setCleanupPreview(null);
    setCleanupResult(null);
    try {
      const res = await api.previewBulkCleanup(cleanupPrefix.trim());
      setCleanupPreview(res);
      setCleanupSelectedIds(res.matched_campaigns.map((c) => c.campaign_id));
    } catch (err) {
      setCleanupError(
        err instanceof Error
          ? err.message
          : "Ошибка поиска кампаний для удаления"
      );
    } finally {
      setCleanupBusy(false);
    }
  };

  const handleApplyCleanup = async () => {
    if (cleanupSelectedIds.length === 0) return;
    if (
      !window.confirm(
        `Удалить ${cleanupSelectedIds.length} кампаний с префиксом «${cleanupPrefix.trim()}» из Keitaro?`
      )
    ) {
      return;
    }
    setCleanupBusy(true);
    setCleanupError(null);
    try {
      const res = await api.applyBulkCleanup(
        cleanupPrefix.trim(),
        cleanupSelectedIds
      );
      setCleanupResult(res);
      setCleanupPreview(null);
      void loadCampaigns();
    } catch (err) {
      setCleanupError(
        err instanceof Error ? err.message : "Ошибка массового удаления"
      );
    } finally {
      setCleanupBusy(false);
    }
  };

  const handleBulkCsvUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      if (lines.length > 0 && /name|название/i.test(lines[0]) && /geo/i.test(lines[0])) {
        lines.shift();
      }
      setBulkText(lines.join("\n"));
      setBulkError(null);
    } catch {
      setBulkError("Не удалось прочитать CSV-файл");
    } finally {
      event.target.value = "";
    }
  };

  const handleExportConfigs = async (format: "json" | "csv") => {
    setExportBusy(true);
    setGlobalBulkError(null);
    try {
      await api.exportCampaigns(format);
    } catch (err) {
      setGlobalBulkError(
        err instanceof Error ? err.message : "Не удалось экспортировать конфигурации"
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

  const handleRunDiff = async () => {
    if (!diffRefId || diffTargetIds.length === 0) return;
    setDiffBusy(true);
    setDiffError(null);
    setDiffResult(null);
    setAlignResult(null);
    try {
      const res = await api.diffCampaigns(Number(diffRefId), diffTargetIds);
      setDiffResult(res);
    } catch (err) {
      setDiffError(
        err instanceof Error ? err.message : "Ошибка сравнения кампаний"
      );
    } finally {
      setDiffBusy(false);
    }
  };

  const handleAlignToRef = async () => {
    if (!diffRefId || diffTargetIds.length === 0) return;
    setDiffBusy(true);
    setDiffError(null);
    setAlignResult(null);
    try {
      const res = await api.alignCampaigns(Number(diffRefId), diffTargetIds);
      setAlignResult(res);
      const updatedDiff = await api.diffCampaigns(
        Number(diffRefId),
        diffTargetIds
      );
      setDiffResult(updatedDiff);
    } catch (err) {
      setDiffError(
        err instanceof Error ? err.message : "Ошибка выравнивания кампаний"
      );
    } finally {
      setDiffBusy(false);
    }
  };

  const parseGeos = (raw: string): string[] =>
    raw
      .split(/[\s,;]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);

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
    } catch (err) {
      setStreamUpdError(
        err instanceof Error ? err.message : "Ошибка предпросмотра"
      );
    } finally {
      setStreamUpdBusy(false);
    }
  };

  const handleApplyStreamUpdate = async () => {
    if (streamUpdIds.length === 0) return;
    setStreamUpdBusy(true);
    setStreamUpdError(null);
    setStreamUpdResult(null);
    try {
      const res = await api.applyBulkStreamUpdate({
        campaign_ids: streamUpdIds,
        redirect_url: streamUpdUrl.trim() || null,
        add_countries: parseGeos(streamUpdAddGeos),
        remove_countries: parseGeos(streamUpdRemoveGeos),
      });
      setStreamUpdResult(res);
    } catch (err) {
      setStreamUpdError(
        err instanceof Error ? err.message : "Ошибка массового обновления потоков"
      );
    } finally {
      setStreamUpdBusy(false);
    }
  };

  return (
    <div className="stack">
      <section className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">Бэкап и мониторинг</p>
            <p className="muted-copy">
              Выгрузите текущие конфигурации кампаний и потоков перед массовыми правками или отправьте Health-отчёт.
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
          <div className="alert alert-danger" style={{ marginTop: "0.75rem" }} role="alert">
            {globalBulkError}
          </div>
        )}
        {notifyResult && (
          <div className="alert alert-success" style={{ marginTop: "0.75rem" }} role="status">
            Проверено кампаний: <strong>{notifyResult.checked_campaigns}</strong> · С
            проблемами: <strong>{notifyResult.unhealthy_campaigns}</strong> · Каналы:{" "}
            {notifyResult.delivered_channels.length > 0
              ? notifyResult.delivered_channels.join(", ")
              : "webhook/telegram не настроены (локальный отчёт)"}
            {notifyResult.errors.length > 0 && ` · Ошибки: ${notifyResult.errors.join("; ")}`}
          </div>
        )}
      </section>

      <div
        className="nav-tabs"
        role="tablist"
        aria-label="Инструменты массовых операций"
      >
        {(
          [
            ["create", "Bulk Create"],
            ["clone", "Clone to GEOs"],
            ["replace", "Замена оффера"],
            ["state", "Статус кампаний"],
            ["domain", "Смена домена"],
            ["diff", "Сравнение (Diff)"],
            ["stream_update", "Фильтры / URL"],
            ["inspector", "Инспектор оффера"],
            ["cleanup", "Уборка тестовых"],
          ] as [BulkTab, string][]
        ).map(([key, label]) => (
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

      {/* 1. Bulk Create */}
      {bulkTab === "create" && (
      <section className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">Массовый запуск</p>
            <h1 className="page-title">Bulk Create (пакетное создание)</h1>
            <p className="muted-copy">
              Вставьте список строк в формате{" "}
              <code>Название, GEO, Offer ID</code> (по одной на строке). Каждая
              строка обрабатывается независимо.
            </p>
          </div>
        </div>

        <form className="form-grid" onSubmit={handleBulkCreate}>
          <div className="field field-span-2">
            <div
              className="btn-row"
              style={{ justifyContent: "space-between", marginBottom: "0.35rem" }}
            >
              <label htmlFor="bulk-lines">Список кампаний</label>
              <label className="btn btn-secondary btn-sm" style={{ cursor: "pointer" }}>
                Загрузить CSV
                <input
                  type="file"
                  accept=".csv,.txt"
                  onChange={(e) => void handleBulkCsvUpload(e)}
                  style={{ display: "none" }}
                />
              </label>
            </div>
            <textarea
              id="bulk-lines"
              rows={5}
              className="bulk-textarea"
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
              placeholder={"Camp_DE, DE, 18004\nCamp_ES, ES, 18005"}
            />
          </div>

          <div className="field">
            <label htmlFor="bulk-domain">Домен</label>
            <select
              id="bulk-domain"
              required
              value={domainId}
              onChange={(e) => setDomainId(e.target.value)}
              disabled={!meta}
            >
              {meta?.domains.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} (#{d.id})
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="bulk-group">Группа</label>
            <select
              id="bulk-group"
              required
              value={groupId}
              onChange={(e) => setGroupId(e.target.value)}
              disabled={!meta}
            >
              {meta?.groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} (#{g.id})
                </option>
              ))}
            </select>
          </div>

          <div className="field field-span-2">
            <label htmlFor="bulk-source">Источник трафика</label>
            <select
              id="bulk-source"
              required
              value={trafficSourceId}
              onChange={(e) => setTrafficSourceId(e.target.value)}
              disabled={!meta}
            >
              {meta?.traffic_sources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} (#{s.id})
                </option>
              ))}
            </select>
          </div>

          {bulkError && (
            <div className="alert alert-danger field-span-2" role="alert">
              {bulkError}
            </div>
          )}

          <div className="form-actions field-span-2">
            <button
              type="submit"
              className="btn btn-primary"
              disabled={bulkSubmitting || !meta}
            >
              {bulkSubmitting ? "Создание пакета…" : "Создать кампании"}
            </button>
          </div>
        </form>

        {bulkResult && (
          <div className="stack" style={{ marginTop: "1rem" }}>
            <div className="alert alert-success">
              Обработано: {bulkResult.total} · Успешно: {bulkResult.succeeded} ·
              Ошибок: {bulkResult.failed}
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Название</th>
                    <th>GEO</th>
                    <th>Offer</th>
                    <th>Статус</th>
                    <th>Ссылки</th>
                  </tr>
                </thead>
                <tbody>
                  {bulkResult.results.map((r) => (
                    <tr key={r.index}>
                      <td className="mono-id">{r.index + 1}</td>
                      <td>{r.name}</td>
                      <td>{r.country_code}</td>
                      <td className="mono-id">#{r.offer_id}</td>
                      <td>
                        <span
                          className={`status-badge ${
                            r.status === "success"
                              ? "status-success"
                              : "status-danger"
                          }`}
                        >
                          {r.status}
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
                              Редактор #{r.campaign_id}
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
          </div>
        )}
      </section>
      )}

      {/* 2. Clone to GEOs */}
      {bulkTab === "clone" && (
      <section className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">Мульти-GEO</p>
            <h2 className="page-title">Clone to GEOs (клонирование на пачку GEO)</h2>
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

          {cloneError && (
            <div className="alert alert-danger field-span-2" role="alert">
              {cloneError}
            </div>
          )}

          <div className="form-actions field-span-2">
            <button
              type="submit"
              className="btn btn-primary"
              disabled={cloneSubmitting || !cloneCampaignId}
            >
              {cloneSubmitting ? "Клонирование…" : "Clone to GEOs"}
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
                        {r.status}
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
      )}

      {/* 3. Bulk Offer Replace */}
      {bulkTab === "replace" && (
      <section className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">Ротация по всем кампаниям</p>
            <h2 className="page-title">
              Bulk Offer Replace (замена / отключение оффера)
            </h2>
            <p className="muted-copy">
              Находит все активные потоки с указанным оффером, перераспределяет
              доли до 100% и показывает предпросмотр до применения.
            </p>
          </div>
        </div>

        <div className="form-grid-3">
          <div className="field">
            <label htmlFor="replace-src">Заменяемый оффер</label>
            <select
              id="replace-src"
              value={sourceOfferId}
              onChange={(e) => setSourceOfferId(e.target.value)}
              disabled={!meta}
            >
              {meta?.offers.map((o) => (
                <option key={o.id} value={o.id}>
                  #{o.id} · {o.name}
                </option>
              ))}
            </select>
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
            <select
              id="replace-dst"
              value={targetOfferId}
              onChange={(e) => setTargetOfferId(e.target.value)}
              disabled={!meta || replaceMode === "disable"}
            >
              {meta?.offers.map((o) => (
                <option key={o.id} value={o.id}>
                  #{o.id} · {o.name}
                </option>
              ))}
            </select>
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
          <div
            className="alert alert-danger"
            style={{ marginTop: "0.875rem" }}
            role="alert"
          >
            {replaceError}
          </div>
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
                                <span>{d.name}:</span>{" "}
                                {d.before_share ?? 0}% →{" "}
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

            {replacePreview.skipped_streams.length > 0 && (
              <div className="alert alert-warning">
                <div>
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
                </div>
              </div>
            )}
          </div>
        )}

        {replaceApplyResult && (
          <div
            className="alert alert-success"
            style={{ marginTop: "1rem" }}
            role="status"
          >
            Применено потоков: {replaceApplyResult.succeeded} из{" "}
            {replaceApplyResult.total_streams} (ошибок:{" "}
            {replaceApplyResult.failed})
          </div>
        )}
      </section>
      )}

      {/* 4. Массовое включение / пауза кампаний */}
      {bulkTab === "state" && (
        <section className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">Статус трафика</p>
              <h2 className="page-title">Массовое включение и пауза кампаний</h2>
              <p className="muted-copy">
                Выберите кампании вручную, по группе или с ошибками Health
                Audit и переведите в нужный статус через{" "}
                <code>/enable</code> и <code>/disable</code>.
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
                      (c) => campaignsHealth[String(c.id)]?.status === "error"
                    )
                    .map((c) => c.id)
                )
              }
            >
              С ошибками Health
            </button>
            <select
              aria-label="Выбрать кампании по группе"
              value={stateGroupFilter}
              onChange={(e) => {
                const gid = e.target.value;
                setStateGroupFilter(gid);
                if (gid) {
                  setSelectedStateIds(
                    campaigns
                      .filter((c) => String(c.group_id ?? "") === gid)
                      .map((c) => c.id)
                  );
                }
              }}
              style={{ width: "auto" }}
            >
              <option value="">По группе…</option>
              {meta?.groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setSelectedStateIds([])}
            >
              Сбросить
            </button>
          </div>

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
                    <tr key={c.id}>
                      <td>
                        <input
                          type="checkbox"
                          checked={checked}
                          aria-label={`Выбрать кампанию ${c.name}`}
                          onChange={() => toggleStateSelection(c.id)}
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
                          {c.state === "disabled" ? "Paused" : "Active"}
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
                            {h.status === "ok"
                              ? "OK"
                              : `${h.issues.length} пробл.`}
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

          <div className="btn-row" style={{ marginTop: "1rem" }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={stateBusy || selectedStateIds.length === 0}
              onClick={() => void handleBulkState("enable")}
            >
              Включить ({selectedStateIds.length})
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={stateBusy || selectedStateIds.length === 0}
              onClick={() => void handleBulkState("disable")}
            >
              На паузу ({selectedStateIds.length})
            </button>
          </div>

          {stateError && (
            <div
              className="alert alert-danger"
              style={{ marginTop: "0.875rem" }}
              role="alert"
            >
              {stateError}
            </div>
          )}
          {stateResult && (
            <div
              className="alert alert-success"
              style={{ marginTop: "0.875rem" }}
              role="status"
            >
              Статус ({stateResult.action}): успешно {stateResult.succeeded} из{" "}
              {stateResult.total} (ошибок: {stateResult.failed})
            </div>
          )}
        </section>
      )}

      {/* 5. Массовая смена домена */}
      {bulkTab === "domain" && (
        <section className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">Замена паркованного домена</p>
              <h2 className="page-title">Bulk Domain Swap</h2>
              <p className="muted-copy">
                Переключает все кампании со старого или забаненного домена на
                новый через <code>PUT /campaigns/&#123;id&#125;</code>.
              </p>
            </div>
          </div>

          <div className="form-grid">
            <div className="field">
              <label htmlFor="swap-src-domain">Исходный домен</label>
              <select
                id="swap-src-domain"
                value={srcDomainId}
                onChange={(e) => setSrcDomainId(e.target.value)}
                disabled={!meta}
              >
                {meta?.domains.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} (#{d.id})
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="swap-dst-domain">Целевой домен</label>
              <select
                id="swap-dst-domain"
                value={dstDomainId}
                onChange={(e) => setDstDomainId(e.target.value)}
                disabled={!meta}
              >
                {meta?.domains.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} (#{d.id})
                  </option>
                ))}
              </select>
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
            <div
              className="alert alert-danger"
              style={{ marginTop: "0.875rem" }}
              role="alert"
            >
              {domainError}
            </div>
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
            <div
              className="alert alert-success"
              style={{ marginTop: "1rem" }}
              role="status"
            >
              Домен заменён у {domainResult.succeeded} из {domainResult.total}{" "}
              кампаний (ошибок: {domainResult.failed}).
            </div>
          )}
        </section>
      )}

      {/* 6. Инспектор оффера */}
      {bulkTab === "inspector" && (
        <section className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">Аудит использования</p>
              <h2 className="page-title">
                Инспектор оффера («Где используется оффер»)
              </h2>
              <p className="muted-copy">
                Показывает все кампании и потоки, в которых сейчас участвует
                выбранный оффер, его долю и статус.
              </p>
            </div>
          </div>

          <div className="form-grid">
            <div className="field field-span-2">
              <label htmlFor="inspect-offer">Оффер</label>
              <select
                id="inspect-offer"
                value={inspectOfferId}
                onChange={(e) => setInspectOfferId(e.target.value)}
                disabled={!meta}
              >
                {meta?.offers.map((o) => (
                  <option key={o.id} value={o.id}>
                    #{o.id} · {o.name} ({o.state || "active"})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="btn-row" style={{ marginTop: "1rem" }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={inspectBusy || !inspectOfferId}
              onClick={() => void handleInspectOffer()}
            >
              {inspectBusy ? "Поиск…" : "Найти использования"}
            </button>
            {inspectOfferId && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setSourceOfferId(inspectOfferId);
                  setBulkTab("replace");
                }}
              >
                Перейти к Bulk Offer Replace →
              </button>
            )}
          </div>

          {inspectError && (
            <div
              className="alert alert-danger"
              style={{ marginTop: "0.875rem" }}
              role="alert"
            >
              {inspectError}
            </div>
          )}

          {inspectResult && (
            <div className="stack" style={{ marginTop: "1rem" }}>
              <div className="alert alert-success">
                Оффер #{inspectResult.offer.id} «{inspectResult.offer.name}»:
                найден в {inspectResult.total_campaigns} кампаниях,{" "}
                {inspectResult.total_streams} потоках.
              </div>
              {inspectResult.usages.length > 0 && (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Кампания</th>
                        <th>Поток</th>
                        <th>Доля</th>
                        <th>Статус оффера</th>
                        <th>Действие</th>
                      </tr>
                    </thead>
                    <tbody>
                      {inspectResult.usages.map((u) => (
                        <tr key={`${u.campaign_id}-${u.stream_id}`}>
                          <td>
                            #{u.campaign_id} · {u.campaign_name}
                          </td>
                          <td>
                            #{u.stream_id} · {u.stream_name}
                          </td>
                          <td>
                            <strong>{u.share}%</strong>
                          </td>
                          <td>
                            <span
                              className={`status-badge ${
                                u.offer_state === "active"
                                  ? "status-success"
                                  : "status-warning"
                              }`}
                            >
                              {u.offer_state}
                            </span>
                          </td>
                          <td>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => onOpenInEditor(u.campaign_id)}
                            >
                              Открыть в редакторе
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* 7. Массовая уборка тестовых кампаний */}
      {bulkTab === "cleanup" && (
        <section className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">Очистка стенда</p>
              <h2 className="page-title">
                Массовая уборка тестовых кампаний
              </h2>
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
            <div
              className="alert alert-danger"
              style={{ marginTop: "0.875rem" }}
              role="alert"
            >
              {cleanupError}
            </div>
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
                        const checked = cleanupSelectedIds.includes(
                          c.campaign_id
                        );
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
                                      ? prev.filter(
                                          (id) => id !== c.campaign_id
                                        )
                                      : [...prev, c.campaign_id]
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
            <div
              className="alert alert-success"
              style={{ marginTop: "1rem" }}
              role="status"
            >
              Удалено кампаний: {cleanupResult.succeeded} из{" "}
              {cleanupResult.total} (ошибок: {cleanupResult.failed}).
            </div>
          )}
        </section>
      )}

      {/* 8. Сравнение кампаний (Diff / Drift Check) */}
      {bulkTab === "diff" && (
        <section className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">Drift Check</p>
              <h1 className="page-title">Сравнение кампаний (Campaign Diff)</h1>
              <p className="muted-copy">
                Выберите эталонную кампанию и клоны, чтобы проверить расхождения по
                потокам, офферам, долям и выровнять их по эталону.
              </p>
            </div>
          </div>

          <div className="form-grid">
            <div className="field field-span-2">
              <label htmlFor="diff-ref-cmp">Эталонная кампания</label>
              <select
                id="diff-ref-cmp"
                value={diffRefId}
                onChange={(e) => {
                  setDiffRefId(e.target.value);
                  setDiffTargetIds((prev) =>
                    prev.filter((id) => String(id) !== e.target.value)
                  );
                }}
              >
                {campaigns.map((c) => (
                  <option key={c.id} value={c.id}>
                    #{c.id} · {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="field field-span-2">
              <label>Целевые кампании для сравнения</label>
              <div className="table-wrap" style={{ maxHeight: "14rem", overflowY: "auto" }}>
                <table className="data-table">
                  <tbody>
                    {campaigns
                      .filter((c) => String(c.id) !== diffRefId)
                      .map((c) => {
                        const checked = diffTargetIds.includes(c.id);
                        return (
                          <tr key={c.id}>
                            <td style={{ width: "2.5rem" }}>
                              <input
                                type="checkbox"
                                checked={checked}
                                aria-label={`Сравнить ${c.name}`}
                                onChange={() =>
                                  setDiffTargetIds((prev) =>
                                    prev.includes(c.id)
                                      ? prev.filter((id) => id !== c.id)
                                      : [...prev, c.id]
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
            <div className="alert alert-danger" style={{ marginTop: "0.875rem" }} role="alert">
              {diffError}
            </div>
          )}

          {alignResult && (
            <div className="alert alert-success" style={{ marginTop: "0.875rem" }} role="status">
              Выровнено кампаний: {alignResult.succeeded} из {alignResult.total} (ошибок:{" "}
              {alignResult.failed}).
            </div>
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
                      {t.in_sync ? "Совпадает" : "Есть расхождения"}
                    </span>
                  </div>
                  <ul className="diff-list" style={{ marginTop: "0.5rem" }}>
                    {t.differences.map((d) => (
                      <li key={`${t.campaign_id}-${d.stream_index}`} className="diff-item">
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
      )}

      {/* 9. Массовое обновление фильтров GEO и URL редиректа */}
      {bulkTab === "stream_update" && (
        <section className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">Safe-page и GEO</p>
              <h1 className="page-title">Массовое обновление фильтров и URL</h1>
              <p className="muted-copy">
                Обновите URL редиректа и/или добавьте/удалите страны в GEO-фильтрах
                выбранных кампаний с предпросмотром.
              </p>
            </div>
          </div>

          <div className="form-grid">
            <div className="field field-span-2">
              <label htmlFor="stream-upd-url">Новый URL редиректа (опционально)</label>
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
              <div className="table-wrap" style={{ maxHeight: "14rem", overflowY: "auto" }}>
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
                                    : [...prev, c.id]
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
            <div className="alert alert-danger" style={{ marginTop: "0.875rem" }} role="alert">
              {streamUpdError}
            </div>
          )}

          {streamUpdPreview && (
            <div className="stack" style={{ marginTop: "1rem" }}>
              {streamUpdPreview.affected_streams.length === 0 ? (
                <p className="muted-copy">Подходящих потоков для изменения не найдено.</p>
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
                            {s.old_redirect_url || "—"} → {s.new_redirect_url || "—"}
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
            <div className="alert alert-success" style={{ marginTop: "1rem" }} role="status">
              Обновлено потоков: {streamUpdResult.succeeded} из {streamUpdResult.total}{" "}
              (ошибок: {streamUpdResult.failed}).
            </div>
          )}
        </section>
      )}
    </div>
  );
}

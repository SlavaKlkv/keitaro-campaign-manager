import { useCallback, useEffect, useState } from "react";
import { api } from "../api/client";
import type { CampaignSummary, MetaResponse } from "../types";
import { BulkCloneTab } from "./bulk/BulkCloneTab";
import { BulkCreateTab } from "./bulk/BulkCreateTab";
import { CampaignCreator } from "./CampaignCreator";

export type CreateMode = "single" | "package" | "clone";

const CREATE_MODES: readonly [CreateMode, string][] = [
  ["single", "Одна кампания"],
  ["package", "Пакет"],
  ["clone", "По GEO"],
];

const CREATE_MODE_STORAGE_KEY = "kcm-create-mode";
const VALID_CREATE_MODES: readonly CreateMode[] = [
  "single",
  "package",
  "clone",
];

function readInitialCreateMode(): CreateMode {
  if (typeof window === "undefined") {
    return "single";
  }
  const param = new URLSearchParams(window.location.search).get("create");
  if (param && (VALID_CREATE_MODES as readonly string[]).includes(param)) {
    return param as CreateMode;
  }
  try {
    const saved = window.localStorage.getItem(CREATE_MODE_STORAGE_KEY);
    if (saved && (VALID_CREATE_MODES as readonly string[]).includes(saved)) {
      return saved as CreateMode;
    }
  } catch {
    /* Игнорируем недоступность localStorage */
  }
  return "single";
}

interface CampaignCreateHubProps {
  meta: MetaResponse | null;
  metaLoading: boolean;
  metaError: string | null;
  onReloadMeta: (refresh?: boolean) => void;
  onCreated: (campaign: { id: number }) => void;
  onOpenInEditor: (campaignId: number) => void;
}

/** Раздел «Создать»: одна кампания, пакетный список или клонирование по GEO. */
export function CampaignCreateHub({
  meta,
  metaLoading,
  metaError,
  onReloadMeta,
  onCreated,
  onOpenInEditor,
}: CampaignCreateHubProps) {
  const [mode, setMode] = useState<CreateMode>(() => readInitialCreateMode());
  const [campaigns, setCampaigns] = useState<CampaignSummary[]>([]);

  const loadCampaigns = useCallback(async () => {
    try {
      const list = await api.listCampaigns();
      setCampaigns(list);
    } catch {
      /* Список подгрузится позже при наличии подключения */
    }
  }, []);

  useEffect(() => {
    void loadCampaigns();
  }, [loadCampaigns]);

  useEffect(() => {
    try {
      window.localStorage.setItem(CREATE_MODE_STORAGE_KEY, mode);
    } catch {
      /* Игнорируем недоступность localStorage */
    }
    const params = new URLSearchParams(window.location.search);
    if (mode === "single") {
      params.delete("create");
    } else {
      params.set("create", mode);
    }
    const qs = params.toString();
    const nextUrl =
      window.location.pathname + (qs ? `?${qs}` : "") + window.location.hash;
    window.history.replaceState(null, "", nextUrl);
  }, [mode]);

  return (
    <div className="stack">
      <div
        className="nav-tabs nav-tabs-scroll"
        role="tablist"
        aria-label="Способы создания кампаний"
      >
        {CREATE_MODES.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={mode === key}
            className={`nav-tab ${mode === key ? "active" : ""}`}
            onClick={() => setMode(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {mode === "single" && (
        <CampaignCreator
          meta={meta}
          metaLoading={metaLoading}
          metaError={metaError}
          onReloadMeta={onReloadMeta}
          onCreated={onCreated}
          onOpenInEditor={onOpenInEditor}
        />
      )}
      {mode === "package" && (
        <BulkCreateTab
          meta={meta}
          onOpenInEditor={onOpenInEditor}
          onReloadCampaigns={loadCampaigns}
        />
      )}
      {mode === "clone" && (
        <BulkCloneTab
          campaigns={campaigns}
          onOpenInEditor={onOpenInEditor}
          onReloadCampaigns={loadCampaigns}
        />
      )}
    </div>
  );
}

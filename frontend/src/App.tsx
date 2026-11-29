import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  api,
  ApiError,
  getStoredActor,
  getStoredProfile,
  setBasicAuthCredentials,
  setStoredActor,
  setStoredProfile,
  setUnauthorizedHandler,
} from "./api/client";
import { BulkOperations } from "./components/BulkOperations";
import { CampaignCreator } from "./components/CampaignCreator";
import { CampaignEditor } from "./components/CampaignEditor";
import { ConfirmModal } from "./components/ConfirmModal";
import { Logo } from "./components/Logo";
import { OperationLogs } from "./components/OperationLogs";
import { ReferencesCatalog } from "./components/ReferencesCatalog";
import { ThemeSwitcher } from "./components/ThemeSwitcher";
import type {
  KeitaroProfileInfo,
  MetaResponse,
  PendingRollback,
} from "./types";

type ActiveTab = "creator" | "editor" | "bulk" | "references" | "logs";

const VALID_TABS: readonly ActiveTab[] = [
  "creator",
  "editor",
  "bulk",
  "references",
  "logs",
];
const TAB_STORAGE_KEY = "kcm-active-tab";

function readInitialTab(): ActiveTab {
  if (typeof window === "undefined") {
    return "creator";
  }
  const param = new URLSearchParams(window.location.search).get("tab");
  if (param && (VALID_TABS as readonly string[]).includes(param)) {
    return param as ActiveTab;
  }
  try {
    const saved = window.localStorage.getItem(TAB_STORAGE_KEY);
    if (saved && (VALID_TABS as readonly string[]).includes(saved)) {
      return saved as ActiveTab;
    }
  } catch {
    /* Игнорируем недоступность localStorage */
  }
  return "creator";
}

function readInitialCampaignId(): number | null {
  if (typeof window === "undefined") {
    return null;
  }
  const raw = new URLSearchParams(window.location.search).get("campaign");
  if (!raw) {
    return null;
  }
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

interface HealthState {
  status: string;
  database: string;
  demo_mode?: boolean;
}

/** Главный компонент приложения с навигацией и загрузкой справочников Keitaro. */
export function App() {
  const [tab, setTab] = useState<ActiveTab>(() => readInitialTab());
  const [selectedCampaignId, setSelectedCampaignId] = useState<number | null>(
    () => readInitialCampaignId()
  );
  const [pendingRollback, setPendingRollback] =
    useState<PendingRollback | null>(null);
  const [editorDirty, setEditorDirty] = useState(false);
  const [pendingTab, setPendingTab] = useState<ActiveTab | null>(null);

  const switchTab = useCallback(
    (nextTab: ActiveTab) => {
      if (tab === "editor" && nextTab !== "editor" && editorDirty) {
        setPendingTab(nextTab);
        return;
      }
      setTab(nextTab);
    },
    [tab, editorDirty]
  );

  const [health, setHealth] = useState<HealthState | null>(null);
  const [healthError, setHealthError] = useState(false);

  const [meta, setMeta] = useState<MetaResponse | null>(null);
  const [metaLoading, setMetaLoading] = useState(false);
  const [metaError, setMetaError] = useState<string | null>(null);

  const [actor, setActor] = useState(() => getStoredActor());
  const [profiles, setProfiles] = useState<KeitaroProfileInfo[]>([]);
  const [activeProfile, setActiveProfile] = useState(() => getStoredProfile());
  const [authRequired, setAuthRequired] = useState(false);
  const [authUser, setAuthUser] = useState("");
  const [authPass, setAuthPass] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    if (!editorDirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [editorDirty]);

  useEffect(() => {
    try {
      window.localStorage.setItem(TAB_STORAGE_KEY, tab);
    } catch {
      /* Игнорируем недоступность localStorage */
    }
    const params = new URLSearchParams(window.location.search);
    if (tab === "creator") {
      params.delete("tab");
    } else {
      params.set("tab", tab);
    }
    if (tab === "editor" && selectedCampaignId !== null) {
      params.set("campaign", String(selectedCampaignId));
    } else {
      params.delete("campaign");
    }
    const qs = params.toString();
    const nextUrl =
      window.location.pathname + (qs ? `?${qs}` : "") + window.location.hash;
    window.history.replaceState(null, "", nextUrl);
  }, [tab, selectedCampaignId]);

  useEffect(() => {
    setUnauthorizedHandler(() => setAuthRequired(true));
    return () => setUnauthorizedHandler(null);
  }, []);

  useEffect(() => {
    api
      .getHealth()
      .then((data) => {
        setHealth(data);
        setHealthError(data.status !== "ok");
      })
      .catch(() => setHealthError(true));
  }, []);

  const loadMeta = useCallback(async (refresh = false): Promise<boolean> => {
    setMetaLoading(true);
    setMetaError(null);
    try {
      const data = await api.getMeta(refresh);
      setMeta(data);
      return true;
    } catch (err) {
      setMetaError(
        err instanceof ApiError
          ? err.message
          : "Не удалось загрузить справочники Keitaro"
      );
      return false;
    } finally {
      setMetaLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMeta(false);
    api
      .listProfiles()
      .then((items) => setProfiles(items))
      .catch(() => {
        /* Игнорируем ошибку, если профиль один или требуется вход */
      });
  }, [loadMeta]);

  const isDemoMode = Boolean(meta?.demo_mode || health?.demo_mode);
  const dotClass = healthError ? "err" : health?.status === "ok" ? "ok" : "";
  const statusLabel = healthError
    ? "API недоступен"
    : health
      ? `API: ${health.status} · БД: ${health.database}`
      : "Проверка API…";
  const shortStatusLabel = healthError
    ? "API · нет"
    : health
      ? "API"
      : "API…";

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setBasicAuthCredentials(authUser.trim(), authPass);
    const ok = await loadMeta(false);
    if (ok) {
      setAuthRequired(false);
      setAuthPass("");
    } else {
      setAuthError("Неверный логин или пароль");
    }
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <a
          className="brand"
          href="/"
          onClick={(e) => {
            e.preventDefault();
            switchTab("creator");
          }}
        >
          <Logo />
          <span className="brand-text">
            <strong>KT Studio</strong>
            <small>Кампании и потоки Keitaro</small>
          </span>
        </a>

        <nav className="nav-tabs nav-tabs-scroll" aria-label="Разделы приложения">
          <button
            type="button"
            className={`nav-tab ${tab === "creator" ? "active" : ""}`}
            aria-current={tab === "creator" ? "page" : undefined}
            onClick={() => switchTab("creator")}
          >
            Создание
          </button>
          <button
            type="button"
            className={`nav-tab ${tab === "editor" ? "active" : ""}`}
            aria-current={tab === "editor" ? "page" : undefined}
            onClick={() => switchTab("editor")}
          >
            Управление{editorDirty ? " *" : ""}
          </button>
          <button
            type="button"
            className={`nav-tab ${tab === "bulk" ? "active" : ""}`}
            aria-current={tab === "bulk" ? "page" : undefined}
            onClick={() => switchTab("bulk")}
          >
            Массовые
          </button>
          <button
            type="button"
            className={`nav-tab ${tab === "references" ? "active" : ""}`}
            aria-current={tab === "references" ? "page" : undefined}
            onClick={() => switchTab("references")}
          >
            Справочники
          </button>
          <button
            type="button"
            className={`nav-tab ${tab === "logs" ? "active" : ""}`}
            aria-current={tab === "logs" ? "page" : undefined}
            onClick={() => switchTab("logs")}
          >
            Журнал
          </button>
        </nav>

        <div className="topbar-right">
          {profiles.length > 1 && (
            <select
              className="topbar-select"
              aria-label="Профиль трекера Keitaro"
              title="Выбор активного инстанса Keitaro"
              value={activeProfile || profiles[0]?.id || "default"}
              onChange={(e) => {
                const nextProfile = e.target.value;
                setActiveProfile(nextProfile);
                setStoredProfile(nextProfile);
                setSelectedCampaignId(null);
                void loadMeta(true);
              }}
            >
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          <div
            className="topbar-field"
            title="Имя оператора для журнала операций (заголовок X-Actor)"
          >
            <span className="topbar-field-label" id="topbar-actor-label">
              Оператор
            </span>
            <input
              type="text"
              className="topbar-field-input"
              aria-labelledby="topbar-actor-label"
              placeholder="имя"
              autoComplete="nickname"
              value={actor}
              onChange={(e) => {
                setActor(e.target.value);
                setStoredActor(e.target.value);
              }}
            />
          </div>
          {isDemoMode && (
            <span
              className="status-badge status-warning"
              title="Встроенный in-memory mock Keitaro (DEMO_MODE=true)"
            >
              DEMO
            </span>
          )}
          <div
            className="health-badge"
            role="status"
            aria-live="polite"
            aria-label={statusLabel}
            title={statusLabel}
          >
            <span className={`health-dot ${dotClass}`} aria-hidden="true" />
            <span>{shortStatusLabel}</span>
          </div>
          <ThemeSwitcher />
        </div>
      </header>

      <main className="main-container">
        {authRequired && (
          <section className="card mb-md">
            <div className="card-head">
              <div>
                <p className="eyebrow">HTTP Basic Auth</p>
                <h2>Требуется авторизация</h2>
              </div>
            </div>
            <form className="form-grid" onSubmit={(e) => void handleLoginSubmit(e)}>
              <div className="field">
                <label htmlFor="auth-user">Логин</label>
                <input
                  id="auth-user"
                  type="text"
                  required
                  value={authUser}
                  onChange={(e) => setAuthUser(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="auth-pass">Пароль</label>
                <input
                  id="auth-pass"
                  type="password"
                  required
                  value={authPass}
                  onChange={(e) => setAuthPass(e.target.value)}
                />
              </div>
              {authError && (
                <div className="alert alert-danger field-span-2" role="alert">
                  {authError}
                </div>
              )}
              <div className="btn-row field-span-2">
                <button type="submit" className="btn btn-primary">
                  Войти
                </button>
              </div>
            </form>
          </section>
        )}
        {tab === "creator" && (
          <CampaignCreator
            meta={meta}
            metaLoading={metaLoading}
            metaError={metaError}
            onReloadMeta={(refresh = true) => void loadMeta(refresh)}
            onCreated={(created) => setSelectedCampaignId(created.id)}
            onOpenInEditor={(campaignId) => {
              setSelectedCampaignId(campaignId);
              setTab("editor");
            }}
          />
        )}
        {tab === "editor" && (
          <CampaignEditor
            meta={meta}
            initialCampaignId={selectedCampaignId}
            pendingRollback={pendingRollback}
            onClearPendingRollback={() => setPendingRollback(null)}
            onDirtyChange={setEditorDirty}
          />
        )}
        {tab === "bulk" && (
          <BulkOperations
            meta={meta}
            onOpenInEditor={(campaignId) => {
              setSelectedCampaignId(campaignId);
              setTab("editor");
            }}
          />
        )}
        {tab === "references" && (
          <ReferencesCatalog
            meta={meta}
            metaLoading={metaLoading}
            metaError={metaError}
            onReloadMeta={(refresh = true) => void loadMeta(refresh)}
            onOpenInEditor={(campaignId) => {
              setSelectedCampaignId(campaignId);
              setTab("editor");
            }}
          />
        )}
        {tab === "logs" && (
          <OperationLogs
            onRollbackToSnapshot={(rollback) => {
              setPendingRollback(rollback);
              setSelectedCampaignId(rollback.campaignId);
              setTab("editor");
            }}
          />
        )}
      </main>
      <ConfirmModal
        open={pendingTab !== null}
        title="Несохранённые изменения"
        message="В редакторе есть несохранённые изменения. Перейти на другую вкладку и сбросить черновик?"
        confirmLabel="Перейти и сбросить"
        cancelLabel="Остаться"
        variant="danger"
        onConfirm={() => {
          if (pendingTab) {
            setEditorDirty(false);
            setTab(pendingTab);
          }
          setPendingTab(null);
        }}
        onCancel={() => setPendingTab(null)}
      />
    </div>
  );
}

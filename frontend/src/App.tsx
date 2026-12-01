import { SearchableSelect } from "./components/Autocomplete";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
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
import { ActorField } from "./components/ActorField";
import { BulkOperations } from "./components/BulkOperations";
import { CampaignCreateHub } from "./components/CampaignCreateHub";
import { CampaignEditor } from "./components/CampaignEditor";
import { ConfirmModal } from "./components/ConfirmModal";
import { FlashAlert } from "./components/FlashAlert";
import { HealthBadge } from "./components/HealthBadge";
import { Logo } from "./components/Logo";
import { OperationLogs } from "./components/OperationLogs";
import { ReferencesCatalog } from "./components/ReferencesCatalog";
import { ThemeSwitcher } from "./components/ThemeSwitcher";
import type {
  KeitaroProfileInfo,
  MetaResponse,
  PendingRollback,
} from "./types";
import {
  type ActiveTab,
  ACTOR_TABS,
  readInitialCampaignId,
  readInitialTab,
  shouldConfirmLeaveEditor,
  TAB_STORAGE_KEY,
} from "./utils/navigation";

interface HealthState {
  status: string;
  database: string;
  demo_mode?: boolean;
}

/** Главный компонент приложения с навигацией и загрузкой справочников Keitaro. */
export function App() {
  const [tab, setTab] = useState<ActiveTab>(() => readInitialTab());
  const [selectedCampaignId, setSelectedCampaignId] = useState<number | null>(
    () => readInitialCampaignId(),
  );
  const [pendingRollback, setPendingRollback] =
    useState<PendingRollback | null>(null);
  const [editorDirty, setEditorDirty] = useState(false);
  const [pendingTab, setPendingTab] = useState<ActiveTab | null>(null);

  const switchTab = useCallback(
    (nextTab: ActiveTab) => {
      if (shouldConfirmLeaveEditor(tab, nextTab, editorDirty)) {
        setPendingTab(nextTab);
        return;
      }
      setTab(nextTab);
    },
    [tab, editorDirty],
  );

  const [health, setHealth] = useState<HealthState | null>(null);
  const [healthError, setHealthError] = useState(false);

  const [meta, setMeta] = useState<MetaResponse | null>(null);
  const [metaLoading, setMetaLoading] = useState(false);
  const [metaError, setMetaError] = useState<string | null>(null);
  const metaRef = useRef(meta);
  metaRef.current = meta;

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
    if (tab === "create") {
      params.delete("tab");
    } else {
      params.set("tab", tab);
    }
    if (tab !== "create") {
      params.delete("create");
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
        setHealthError(false);
      })
      .catch(() => {
        setHealth(null);
        setHealthError(true);
      });
  }, []);

  const metaRequest = useRef(0);

  const loadMeta = useCallback(async (refresh = false): Promise<boolean> => {
    const request = ++metaRequest.current;
    // Повторное обновление при уже загруженных справочниках — без UI-busy.
    const quiet = refresh && metaRef.current !== null;
    if (!quiet) setMetaLoading(true);
    setMetaError(null);
    try {
      const data = await api.getMeta(refresh);
      if (request !== metaRequest.current) return false;
      setMeta(data);
      return true;
    } catch (err) {
      if (request !== metaRequest.current) return false;
      setMetaError(
        err instanceof ApiError
          ? err.message
          : "Не удалось загрузить справочники Keitaro",
      );
      return false;
    } finally {
      if (request === metaRequest.current && !quiet) setMetaLoading(false);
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

  const isDemoMode = Boolean(meta?.demo_mode ?? health?.demo_mode);

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setBasicAuthCredentials(authUser.trim(), authPass);
    const ok = await loadMeta(false);
    if (ok) {
      setAuthRequired(false);
      const login = authUser.trim();
      if (login) {
        setActor(login);
        setStoredActor(login);
      }
      void api
        .listProfiles()
        .then(setProfiles)
        .catch(() => undefined);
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
            switchTab("create");
          }}
        >
          <Logo />
          <span className="brand-text">
            <strong>KT Studio</strong>
            <small>Кампании и потоки Keitaro</small>
          </span>
        </a>

        <nav
          className="nav-tabs nav-tabs-scroll"
          aria-label="Разделы приложения"
        >
          <button
            type="button"
            className={`nav-tab ${tab === "create" ? "active" : ""}`}
            aria-current={tab === "create" ? "page" : undefined}
            onClick={() => switchTab("create")}
          >
            Создание
          </button>
          <button
            type="button"
            className={`nav-tab ${tab === "editor" ? "active" : ""}`}
            aria-current={tab === "editor" ? "page" : undefined}
            onClick={() => switchTab("editor")}
          >
            Редактор{editorDirty ? " *" : ""}
          </button>
          <button
            type="button"
            className={`nav-tab ${tab === "operations" ? "active" : ""}`}
            aria-current={tab === "operations" ? "page" : undefined}
            onClick={() => switchTab("operations")}
          >
            Операции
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
            <SearchableSelect
              className="topbar-select"
              aria-label="Профиль трекера Keitaro"
              title="Выбор активного инстанса Keitaro"
              value={activeProfile || profiles[0]?.id || "default"}
              disabled={editorDirty || metaLoading}
              onValueChange={(value) => {
                setMeta(null);
                setPendingRollback(null);
                const nextProfile = value;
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
            </SearchableSelect>
          )}
          {ACTOR_TABS.includes(tab) && (
            <ActorField
              value={actor}
              onChange={setActor}
              profileKey={activeProfile}
            />
          )}
          {isDemoMode && (
            <span
              className="status-badge status-warning"
              title="Встроенный in-memory mock Keitaro (DEMO_MODE=true)"
            >
              DEMO
            </span>
          )}
          <HealthBadge health={health} unreachable={healthError} />
          <ThemeSwitcher />
        </div>
      </header>

      <main className="main-container" key={activeProfile}>
        {authRequired && (
          <section className="card mb-md">
            <div className="card-head">
              <div>
                <p className="eyebrow">HTTP Basic Auth</p>
                <h2>Требуется авторизация</h2>
              </div>
            </div>
            <form
              className="form-grid"
              onSubmit={(e) => void handleLoginSubmit(e)}
            >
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
                <FlashAlert
                  className="field-span-2"
                  variant="danger"
                  message={authError}
                  onDismiss={() => setAuthError(null)}
                />
              )}
              <div className="btn-row field-span-2">
                <button type="submit" className="btn btn-primary">
                  Войти
                </button>
              </div>
            </form>
          </section>
        )}
        {tab === "create" && (
          <CampaignCreateHub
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
        {tab === "operations" && (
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

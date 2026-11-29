export type ActiveTab =
  | "create"
  | "editor"
  | "operations"
  | "references"
  | "logs";

export const VALID_TABS: readonly ActiveTab[] = [
  "create",
  "editor",
  "operations",
  "references",
  "logs",
];

/** Старые ключи вкладок из URL/localStorage → актуальные. */
export const LEGACY_TAB_MAP: Record<string, ActiveTab> = {
  creator: "create",
  bulk: "operations",
};

export const TAB_STORAGE_KEY = "kcm-active-tab";

/** Вкладки, где действия пишутся в журнал — там нужен выбор оператора. */
export const ACTOR_TABS: readonly ActiveTab[] = [
  "create",
  "editor",
  "operations",
];

/** Нормализует сырое значение вкладки из URL или localStorage. */
export function normalizeTab(raw: string | null): ActiveTab | null {
  if (!raw) return null;
  if ((VALID_TABS as readonly string[]).includes(raw)) {
    return raw as ActiveTab;
  }
  return LEGACY_TAB_MAP[raw] ?? null;
}

/** Нужно ли подтверждение ухода с редактора с несохранённым черновиком. */
export function shouldConfirmLeaveEditor(
  currentTab: ActiveTab,
  nextTab: ActiveTab,
  editorDirty: boolean,
): boolean {
  return currentTab === "editor" && nextTab !== "editor" && editorDirty;
}

/** Начальная вкладка: URL → deep-link create → localStorage → create. */
export function readInitialTab(
  search: string = typeof window !== "undefined" ? window.location.search : "",
  storageGetItem: (key: string) => string | null = (key) => {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
): ActiveTab {
  const params = new URLSearchParams(search);
  const fromUrl = normalizeTab(params.get("tab"));
  if (fromUrl) return fromUrl;
  // Deep-link режима создания (?create=package|clone) важнее сохранённой вкладки.
  const createMode = params.get("create");
  if (
    createMode === "single" ||
    createMode === "package" ||
    createMode === "clone"
  ) {
    return "create";
  }
  const fromStorage = normalizeTab(storageGetItem(TAB_STORAGE_KEY));
  if (fromStorage) return fromStorage;
  return "create";
}

/** Читает id кампании из query-параметра campaign. */
export function readInitialCampaignId(
  search: string = typeof window !== "undefined" ? window.location.search : "",
): number | null {
  const raw = new URLSearchParams(search).get("campaign");
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

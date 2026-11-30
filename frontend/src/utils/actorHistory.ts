const STORAGE_KEY = "kt_studio_actor_history";

export function readActorHistory(): string[] {
  try {
    const stored: unknown = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY) ?? "[]",
    );
    return Array.isArray(stored)
      ? [
          ...new Set(
            stored
              .filter((item): item is string => typeof item === "string")
              .map((item) => item.trim())
              .filter(Boolean),
          ),
        ]
      : [];
  } catch {
    return [];
  }
}

export function rememberActor(name: string): string[] {
  const cleaned = name.trim();
  const names = readActorHistory();
  if (!cleaned) return names;
  const next = [cleaned, ...names.filter((item) => item !== cleaned)];
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Сохраняем выбор в текущей сессии, даже если хранилище браузера недоступно.
  }
  return next;
}

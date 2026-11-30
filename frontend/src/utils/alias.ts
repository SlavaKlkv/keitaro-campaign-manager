/** Собирает URL-safe подсказку алиаса из названия кампании. */
export function suggestAliasFromName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

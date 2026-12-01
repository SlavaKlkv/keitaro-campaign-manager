import { useMemo, useState } from "react";
import {
  buildPaginationItems,
  Pagination,
  type PaginationItem,
} from "./Pagination";
import { ThemeSwitcher } from "./ThemeSwitcher";

function formatItems(items: PaginationItem[]): string {
  return items
    .map((item) => {
      if (item.type === "edge") {
        return String(item.page);
      }
      if (item.type === "page" || item.type === "current") {
        return String(item.page);
      }
      if (item.type === "prev") return "<";
      if (item.type === "next") return ">";
      return "?";
    })
    .join("  ");
}

/** Ручная лаборатория пагинации: крути число страниц и смотри полосу. Открыть: ?lab=pagination */
export function PaginationLab() {
  const [totalPages, setTotalPages] = useState(15);
  const [page, setPage] = useState(8);
  const [perPage, setPerPage] = useState(10);

  const safeTotal = Math.max(1, Math.min(99, totalPages));
  const safePage = Math.min(Math.max(1, page), safeTotal);
  const totalItems = safeTotal * perPage;

  const items = useMemo(
    () => buildPaginationItems(safePage, safeTotal),
    [safePage, safeTotal],
  );

  const phase =
    safeTotal <= 5
      ? `1–5: все номера (${safeTotal})`
      : safePage < 5
        ? "6+ у начала: 1 2 3 4 5 в ряд"
        : safePage > safeTotal - 4
          ? "6+ у конца: последние 5 цифр в ряд"
          : "6+ середина: 1 < C/ввод > T (центр не 1 и не T)";

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-text">
            <strong>Pagination Lab</strong>
            <small>Ручная проверка полосы страниц</small>
          </span>
        </div>
        <ThemeSwitcher />
      </header>

      <main className="main-container" style={{ maxWidth: 720 }}>
        <section className="card" style={{ padding: "1.25rem" }}>
          <h1 className="page-title" style={{ marginTop: 0 }}>
            Симулятор
          </h1>
          <p className="muted-copy" style={{ marginTop: 0 }}>
            Режим: <strong>{phase}</strong>
          </p>

          <label className="field" style={{ display: "grid", gap: "0.35rem" }}>
            <span>
              Всего страниц: <strong>{safeTotal}</strong>
            </span>
            <input
              type="range"
              min={1}
              max={30}
              value={safeTotal}
              onChange={(e) => {
                const next = Number(e.target.value);
                setTotalPages(next);
                setPage((p) => Math.min(p, next));
              }}
            />
            <input
              type="number"
              min={1}
              max={99}
              value={safeTotal}
              onChange={(e) => {
                const next = Math.max(1, Math.min(99, Number(e.target.value) || 1));
                setTotalPages(next);
                setPage((p) => Math.min(p, next));
              }}
            />
          </label>

          <label
            className="field"
            style={{ display: "grid", gap: "0.35rem", marginTop: "1rem" }}
          >
            <span>
              Текущая страница: <strong>{safePage}</strong>
            </span>
            <input
              type="range"
              min={1}
              max={safeTotal}
              value={safePage}
              onChange={(e) => setPage(Number(e.target.value))}
            />
          </label>

          <label
            className="field"
            style={{ display: "grid", gap: "0.35rem", marginTop: "1rem" }}
          >
            <span>Записей на странице (для summary)</span>
            <select
              value={perPage}
              onChange={(e) => setPerPage(Number(e.target.value))}
            >
              {[10, 20, 50, 100].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>

          <p className="muted-copy" style={{ marginTop: "1.25rem" }}>
            Схема: <code>{formatItems(items)}</code>
          </p>
        </section>

        <section className="card" style={{ marginTop: "1rem", padding: "0 1.25rem" }}>
          <Pagination
            totalItems={totalItems}
            page={safePage}
            perPage={perPage}
            onPageChange={setPage}
            onPerPageChange={(next) => {
              setPerPage(next);
            }}
            ariaLabel="Лаборатория пагинации"
            perPageAriaLabel="Записей на странице в лаборатории"
          />
        </section>

        <p className="muted-copy" style={{ marginTop: "1rem" }}>
          Быстрые пресеты:{" "}
          {[
            [3, 1],
            [5, 3],
            [6, 1],
            [6, 3],
            [6, 4],
            [7, 3],
            [7, 4],
            [7, 5],
            [8, 1],
            [15, 1],
            [15, 2],
            [15, 3],
            [15, 8],
            [15, 12],
            [15, 15],
          ].map(([total, current]) => (
            <button
              key={`${total}-${current}`}
              type="button"
              className="pagination-page"
              style={{ margin: "0.15rem" }}
              onClick={() => {
                setTotalPages(total);
                setPage(current);
              }}
            >
              {total}p/{current}
            </button>
          ))}
        </p>
      </main>
    </div>
  );
}

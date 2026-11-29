export const DEFAULT_PER_PAGE_OPTIONS = [10, 20, 50, 100] as const;

export function readSavedPerPage(
  storageKey: string,
  fallback = 20,
  options: readonly number[] = DEFAULT_PER_PAGE_OPTIONS
): number {
  try {
    const raw = window.localStorage.getItem(storageKey);
    const parsed = Number(raw);
    return options.includes(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

export function buildPaginationPages(
  current: number,
  total: number
): Array<number | "..."> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, index) => index + 1);
  }
  const pages: Array<number | "..."> = [1];
  const left = Math.max(2, current - 1);
  const right = Math.min(total - 1, current + 1);
  if (left > 2) pages.push("...");
  for (let page = left; page <= right; page += 1) {
    pages.push(page);
  }
  if (right < total - 1) pages.push("...");
  pages.push(total);
  return pages;
}

export interface PaginationProps {
  totalItems: number;
  page: number;
  perPage: number;
  perPageOptions?: readonly number[];
  onPageChange: (page: number) => void;
  onPerPageChange: (perPage: number) => void;
  disabled?: boolean;
  ariaLabel?: string;
  perPageAriaLabel?: string;
}

/** Панель пагинации с номерами страниц, кнопками Назад/Вперёд и выбором количества записей на странице. */
export function Pagination({
  totalItems,
  page,
  perPage,
  perPageOptions = DEFAULT_PER_PAGE_OPTIONS,
  onPageChange,
  onPerPageChange,
  disabled = false,
  ariaLabel = "Навигация по страницам",
  perPageAriaLabel = "Записей на странице",
}: PaginationProps) {
  if (totalItems <= 0) {
    return null;
  }

  const totalPages = Math.max(1, Math.ceil(totalItems / perPage));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const from = (safePage - 1) * perPage + 1;
  const to = Math.min(totalItems, safePage * perPage);
  const pages = buildPaginationPages(safePage, totalPages);

  const goToPage = (nextPage: number) => {
    if (disabled || nextPage < 1 || nextPage > totalPages || nextPage === safePage) {
      return;
    }
    onPageChange(nextPage);
  };

  return (
    <nav className="pagination" aria-label={ariaLabel}>
      <p className="pagination-summary">
        Показаны {from}–{to} из {totalItems}
      </p>
      <div className="pagination-controls">
        <button
          type="button"
          className="pagination-link"
          disabled={disabled || safePage <= 1}
          onClick={() => goToPage(safePage - 1)}
        >
          Назад
        </button>
        <div className="pagination-pages">
          {pages.map((item, index) => {
            if (item === "...") {
              return (
                <span
                  key={`ellipsis-${index}`}
                  className="pagination-ellipsis"
                  aria-hidden="true"
                >
                  …
                </span>
              );
            }
            if (item === safePage) {
              return (
                <span
                  key={item}
                  className="pagination-page active"
                  aria-current="page"
                >
                  {item}
                </span>
              );
            }
            return (
              <button
                key={item}
                type="button"
                className="pagination-page"
                disabled={disabled}
                onClick={() => goToPage(item)}
              >
                {item}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className="pagination-link"
          disabled={disabled || safePage >= totalPages}
          onClick={() => goToPage(safePage + 1)}
        >
          Вперёд
        </button>
      </div>
      <label className="pagination-jump">
        Страница
        <input
          key={`${safePage}-${totalPages}-${perPage}`}
          type="number"
          inputMode="numeric"
          min={1}
          max={totalPages}
          step={1}
          defaultValue={safePage}
          aria-label="Номер страницы"
          title="Введите номер страницы и нажмите Enter"
          disabled={disabled}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={(e) => {
            const input = e.currentTarget;
            const next = input.valueAsNumber;
            if (!Number.isInteger(next) || next < 1 || next > totalPages) {
              input.value = String(safePage);
              return;
            }
            goToPage(next);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.currentTarget.blur();
            }
            if (e.key === "Escape") {
              e.currentTarget.value = String(safePage);
              e.currentTarget.blur();
            }
          }}
        />
        <span>из {totalPages}</span>
      </label>
      <label className="pagination-per-page">
        На странице
        <select
          aria-label={perPageAriaLabel}
          value={perPage}
          disabled={disabled}
          onChange={(e) => {
            const next = Number(e.target.value);
            if (!perPageOptions.includes(next)) return;
            onPerPageChange(next);
          }}
        >
          {perPageOptions.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </label>
    </nav>
  );
}

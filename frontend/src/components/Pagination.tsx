import { useRef, useState } from "react";

export const DEFAULT_PER_PAGE_OPTIONS = [10, 20, 50, 100] as const;

export function readSavedPerPage(
  storageKey: string,
  fallback = 20,
  options: readonly number[] = DEFAULT_PER_PAGE_OPTIONS,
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
  total: number,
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
    if (
      disabled ||
      nextPage < 1 ||
      nextPage > totalPages ||
      nextPage === safePage
    ) {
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
                <PageJump
                  key={`ellipsis-${index}`}
                  page={safePage}
                  totalPages={totalPages}
                  disabled={disabled}
                  onPageChange={goToPage}
                />
              );
            }
            if (item === safePage) {
              return (
                <PageJump
                  key={item}
                  page={safePage}
                  totalPages={totalPages}
                  disabled={disabled}
                  onPageChange={goToPage}
                  current
                  editable={!pages.includes("...")}
                />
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

function PageJump({
  page,
  totalPages,
  disabled,
  onPageChange,
  current = false,
  editable = true,
}: {
  page: number;
  totalPages: number;
  disabled: boolean;
  onPageChange: (page: number) => void;
  current?: boolean;
  editable?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const cancelledRef = useRef(false);
  const committedRef = useRef(false);

  const close = (restoreFocus = true) => {
    setEditing(false);
    if (restoreFocus) {
      requestAnimationFrame(() => triggerRef.current?.focus());
    }
  };

  const startEditing = () => {
    cancelledRef.current = false;
    committedRef.current = false;
    setEditing(true);
  };

  const commitValue = (
    input: HTMLInputElement,
    { reportInvalid }: { reportInvalid: boolean },
  ): boolean => {
    if (committedRef.current) return true;
    const value = input.value.trim();
    const next = Number(value);
    if (
      !/^\d+$/.test(value) ||
      !Number.isSafeInteger(next) ||
      next < 1 ||
      next > totalPages
    ) {
      if (reportInvalid) {
        input.setCustomValidity(
          `Введите целый номер страницы от 1 до ${totalPages}`,
        );
        input.reportValidity();
      }
      return false;
    }
    committedRef.current = true;
    onPageChange(next);
    return true;
  };

  if (editing && !disabled) {
    return (
      <form
        ref={formRef}
        className="pagination-jump-form"
        onSubmit={(event) => {
          event.preventDefault();
          const input = inputRef.current;
          if (!input) return;
          if (commitValue(input, { reportInvalid: true })) {
            close();
          }
        }}
      >
        <input
          ref={inputRef}
          className="pagination-page pagination-page-input"
          type="text"
          inputMode="numeric"
          enterKeyHint="go"
          pattern="[0-9]*"
          aria-label={`Номер страницы от 1 до ${totalPages}`}
          title={`Введите номер от 1 до ${totalPages} и нажмите Enter или кнопку перехода`}
          defaultValue={current ? page : ""}
          placeholder="№"
          autoFocus
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => event.currentTarget.setCustomValidity("")}
          onBlur={(event) => {
            if (formRef.current?.contains(event.relatedTarget as Node)) {
              return;
            }
            if (!cancelledRef.current) {
              commitValue(event.currentTarget, { reportInvalid: false });
            }
            close(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              cancelledRef.current = true;
              close();
            }
          }}
        />
        <button
          type="submit"
          className="pagination-jump-submit"
          aria-label="Перейти к странице"
          title="Перейти к странице"
          onMouseDown={(event) => event.preventDefault()}
        >
          →
        </button>
      </form>
    );
  }

  if (current && (!editable || totalPages === 1)) {
    return (
      <span className="pagination-page active" aria-current="page">
        {page}
      </span>
    );
  }

  return (
    <button
      ref={triggerRef}
      type="button"
      className={
        current
          ? "pagination-page active pagination-page-editable"
          : "pagination-ellipsis pagination-jump-trigger"
      }
      aria-current={current ? "page" : undefined}
      aria-label={
        current
          ? `Страница ${page}. Ввести номер страницы`
          : "Ввести номер страницы"
      }
      title="Перейти к странице по номеру"
      disabled={disabled}
      onClick={startEditing}
    >
      {current ? page : "…"}
    </button>
  );
}

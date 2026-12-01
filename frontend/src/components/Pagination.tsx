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

export type PaginationItem =
  | { type: "page"; page: number }
  | { type: "edge"; page: number }
  | { type: "current"; page: number }
  | { type: "prev"; page: number }
  | { type: "next"; page: number };

function pageItems(current: number, total: number): PaginationItem[] {
  return Array.from({ length: total }, (_, index) => {
    const n = index + 1;
    return n === current
      ? { type: "current" as const, page: n }
      : { type: "page" as const, page: n };
  });
}

/**
 * Полоса пагинации (всегда ≤5 слотов).
 * total ≤ 5 — все номера;
 * total ≥ 6 и C ≤ 4 — `1 2 3 4 5` в ряд (в стрелочном режиме центр не ниже 5);
 * total ≥ 6 и C = T — [1] [<] [T−1] [>] [T/ввод], стрелка вперёд приглушена;
 * иначе — [1] [<] [C/ввод] [>] [T].
 * Подсветка только у текущей цифры; стрелки не подсвечиваем.
 */
export function buildPaginationItems(
  current: number,
  total: number,
): PaginationItem[] {
  if (total <= 0) return [];
  const page = Math.min(Math.max(1, current), total);

  if (total <= 5) {
    return pageItems(page, total);
  }

  // У начала — пять цифр в ряд; в стрелочном режиме центр ≥ 5.
  if (page < 5) {
    return pageItems(page, 5);
  }

  // На последней: в центре предпоследняя, текущая справа, «>» приглушена.
  if (page === total) {
    return [
      { type: "edge", page: 1 },
      { type: "prev", page: total - 1 },
      { type: "page", page: total - 1 },
      { type: "next", page: total },
      { type: "current", page: total },
    ];
  }

  return [
    { type: "edge", page: 1 },
    { type: "prev", page: page - 1 },
    { type: "current", page },
    { type: "next", page: page + 1 },
    { type: "edge", page: total },
  ];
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

/** Панель пагинации с номерами страниц, шевронами prev/next у текущей и выбором количества записей. */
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
  const items = buildPaginationItems(safePage, totalPages);
  // Ввод номера только в стрелочном режиме; когда все цифры в ряд — только подсветка.
  const jumpEditable = items.some(
    (item) => item.type === "prev" || item.type === "next",
  );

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
        <div className="pagination-pages">
          {items.map((item, index) => {
            if (item.type === "current") {
              return (
                <PageJump
                  key={`current-${index}`}
                  page={item.page}
                  totalPages={totalPages}
                  disabled={disabled}
                  onPageChange={goToPage}
                  current
                  editable={jumpEditable}
                />
              );
            }
            if (item.type === "prev" || item.type === "next") {
              const atEdge =
                item.type === "prev" ? safePage <= 1 : safePage >= totalPages;
              return (
                <button
                  key={`${item.type}-${index}`}
                  type="button"
                  className="pagination-page"
                  disabled={disabled || atEdge}
                  aria-label={
                    item.type === "prev"
                      ? "Предыдущая страница"
                      : "Следующая страница"
                  }
                  onClick={() => goToPage(item.page)}
                >
                  <PaginationChevron
                    direction={item.type === "prev" ? "prev" : "next"}
                  />
                </button>
              );
            }
            if (item.type === "edge") {
              return (
                <button
                  key={`edge-${item.page}-${index}`}
                  type="button"
                  className="pagination-page"
                  disabled={disabled || item.page === safePage}
                  aria-label={`Страница ${item.page}`}
                  onClick={() => goToPage(item.page)}
                >
                  {item.page}
                </button>
              );
            }
            return (
              <button
                key={`page-${item.page}-${index}`}
                type="button"
                className="pagination-page"
                disabled={disabled || item.page === safePage}
                aria-label={`Страница ${item.page}`}
                onClick={() => goToPage(item.page)}
              >
                {item.page}
              </button>
            );
          })}
        </div>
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

function PaginationChevron({ direction }: { direction: "prev" | "next" }) {
  return (
    <svg
      className="pagination-chevron"
      viewBox="0 0 8 12"
      aria-hidden="true"
    >
      <path
        d={direction === "prev" ? "M6.5 1 1.5 6l5 5" : "M1.5 1 6.5 6l-5 5"}
      />
    </svg>
  );
}

/** Только цифры, не длиннее maxDigits; ведущий 0 заменяется следующей цифрой. */
export function sanitizePaginationPageInput(
  raw: string,
  maxDigits: number,
): string {
  let digits = raw.replace(/\D/g, "");
  if (digits.length > 1 && digits.startsWith("0")) {
    digits = digits.replace(/^0+/, "") || "0";
  }
  if (maxDigits > 0 && digits.length > maxDigits) {
    digits = digits.slice(0, maxDigits);
  }
  return digits;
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
  const maxDigits = String(Math.max(1, totalPages)).length;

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
    const value = sanitizePaginationPageInput(input.value.trim(), maxDigits);
    const next = Number(value);
    if (
      value === "" ||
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
          maxLength={maxDigits}
          aria-label={`Номер страницы от 1 до ${totalPages}`}
          title={`Введите номер от 1 до ${totalPages} и нажмите Enter или кнопку перехода`}
          defaultValue={current || editable ? String(page) : ""}
          placeholder="№"
          autoFocus
          style={{ width: `${Math.max(2.5, maxDigits + 1.25)}ch` }}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => {
            const input = event.currentTarget;
            input.setCustomValidity("");
            const next = sanitizePaginationPageInput(input.value, maxDigits);
            if (input.value !== next) {
              input.value = next;
            }
          }}
          onBeforeInput={(event) => {
            const native = event.nativeEvent as InputEvent;
            const data = native.data;
            if (data == null || data === "") return;
            if (/\D/.test(data)) {
              event.preventDefault();
              return;
            }
            const input = event.currentTarget;
            if (
              input.value === "0" &&
              input.selectionStart === input.selectionEnd &&
              (input.selectionStart ?? 0) >= 1
            ) {
              event.preventDefault();
              input.value = sanitizePaginationPageInput(
                data,
                maxDigits,
              );
              input.setSelectionRange(input.value.length, input.value.length);
              input.setCustomValidity("");
            }
          }}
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
          aria-label="Подтвердить номер страницы"
          title="Подтвердить"
          onMouseDown={(event) => event.preventDefault()}
        >
          <svg
            className="pagination-jump-check"
            viewBox="0 0 12 10"
            aria-hidden="true"
          >
            <path d="M1.5 5.2 4.6 8.3 10.5 1.5" />
          </svg>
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
          : editable
            ? "pagination-page pagination-page-editable"
            : "pagination-ellipsis pagination-jump-trigger"
      }
      aria-current={current ? "page" : undefined}
      aria-label={
        current || editable
          ? `Страница ${page}. Ввести номер страницы`
          : "Ввести номер страницы"
      }
      title="Перейти к странице по номеру"
      disabled={disabled}
      onClick={startEditing}
    >
      {current || editable ? page : "…"}
    </button>
  );
}

import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type LogsQueryFilters } from "../api/client";
import { FlashAlert } from "./FlashAlert";
import type {
  OfferDiffEntry,
  OperationLogItem,
  PendingRollback,
  SnapshotOfferEntry,
} from "../types";
import {
  OPERATION_OPTIONS,
  operationLabel,
} from "../utils/operationLabels";
import { operationStatusLabel } from "../utils/statusLabels";
import { Autocomplete } from "./Autocomplete";
import { Pagination, readSavedPerPage } from "./Pagination";

interface OperationLogsProps {
  onRollbackToSnapshot?: (rollback: PendingRollback) => void;
}

const FILTER_DEBOUNCE_MS = 300;

function asOfferDiffList(
  details: Record<string, unknown> | null | undefined,
): OfferDiffEntry[] {
  if (!details || !Array.isArray(details.diff)) return [];
  return details.diff.filter(
    (item): item is OfferDiffEntry =>
      typeof item === "object" &&
      item !== null &&
      "offer_id" in item &&
      "change" in item,
  );
}

function asSnapshotOffers(raw: unknown): SnapshotOfferEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (item): item is SnapshotOfferEntry =>
      typeof item === "object" &&
      item !== null &&
      "offer_id" in item &&
      "share" in item,
  );
}

/** Снимок страницы журнала — чтобы отличить «обновилось» от «без изменений». */
function logsPageFingerprint(
  items: OperationLogItem[],
  total: number,
): string {
  return `${total}|${items.map((row) => `${row.id}:${row.status}:${row.summary}`).join(";")}`;
}

/** Типы из журнала; при пустом журнале — полный каталог подписей. */
function mergeOperationOptions(fromJournal: string[]): string[] {
  const ordered: string[] = [];
  for (const name of fromJournal) {
    const key = name.trim();
    if (!key || ordered.includes(key)) continue;
    ordered.push(key);
  }
  return ordered.length > 0 ? ordered : [...OPERATION_OPTIONS];
}

/** Просмотр журнала операций из PostgreSQL с фильтрами, пагинацией, экспортом и откатом к снимку. */
export function OperationLogs({ onRollbackToSnapshot }: OperationLogsProps) {
  const [actors, setActors] = useState<string[]>([]);
  const [operationOptions, setOperationOptions] = useState<string[]>([
    ...OPERATION_OPTIONS,
  ]);
  useEffect(() => {
    let cancelled = false;
    void Promise.all([api.listLogActors(), api.listLogOperations()])
      .then(([actorItems, operationItems]) => {
        if (cancelled) return;
        setActors(actorItems);
        setOperationOptions(mergeOperationOptions(operationItems));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const [logs, setLogs] = useState<OperationLogItem[]>([]);
  const [total, setTotal] = useState(0);
  // true с первого кадра, чтобы «Обновить» не выглядел активным до первой загрузки.
  const [loading, setLoading] = useState(true);
  // После первого ответа API — чтобы при refresh пустого журнала не вспыхивала таблица.
  const [hasLoaded, setHasLoaded] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshNotice, setRefreshNotice] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [operation, setOperation] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [actorFilter, setActorFilter] = useState("");
  const [debouncedActor, setDebouncedActor] = useState("");
  const [resourceIdInput, setResourceIdInput] = useState("");
  const [debouncedResourceId, setDebouncedResourceId] = useState("");
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(() =>
    readSavedPerPage("logsPerPage", 20),
  );
  const cardRef = useRef<HTMLElement | null>(null);
  const hasLoadedRef = useRef(false);
  // Без setState на быстром refresh — иначе кнопка/фильтры перерисовываются.
  const loadingRef = useRef(true);

  // Если выбранный тип пропал из журнала — сбрасываем фильтр.
  useEffect(() => {
    if (operation && !operationOptions.includes(operation)) {
      setOperation("");
    }
  }, [operation, operationOptions]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
    }, FILTER_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedActor(actorFilter.trim());
    }, FILTER_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [actorFilter]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedResourceId(resourceIdInput.trim());
    }, FILTER_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [resourceIdInput]);

  // Черновик полей — чтобы «Сбросить» был доступен сразу при вводе, до debounce.
  const hasDraftFilters = Boolean(
    search.trim() ||
      operation.trim() ||
      statusFilter ||
      actorFilter.trim() ||
      resourceIdInput.trim(),
  );
  const hasActiveFilters = Boolean(
    debouncedSearch ||
      operation.trim() ||
      statusFilter ||
      debouncedActor ||
      debouncedResourceId,
  );
  const emptyStateMessage = hasActiveFilters
    ? "Записей по текущим фильтрам нет."
    : "Журнал пуст.";
  // На повторных запросах не блокируем фильтры жёстким disabled — меньше визуального дёрганья.
  const blockFilters = loading && !hasLoaded;

  const buildFilters = useCallback(
    (currentPage: number): LogsQueryFilters => {
      return {
        limit: perPage,
        offset: (currentPage - 1) * perPage,
        search: debouncedSearch || undefined,
        operation: operation.trim() || undefined,
        status: statusFilter || undefined,
        actor: debouncedActor || undefined,
        resourceId: /^\d+$/.test(debouncedResourceId)
          ? debouncedResourceId
          : undefined,
      };
    },
    [
      perPage,
      debouncedSearch,
      operation,
      statusFilter,
      debouncedActor,
      debouncedResourceId,
    ],
  );

  const logsRequest = useRef(0);
  useEffect(
    () => () => {
      logsRequest.current += 1;
    },
    [],
  );

  const markLoaded = () => {
    hasLoadedRef.current = true;
    setHasLoaded(true);
  };

  const loadLogs = useCallback(
    async (
      targetPage = page,
      options?: { quiet?: boolean },
    ): Promise<{ items: OperationLogItem[]; total: number } | null> => {
      const request = ++logsRequest.current;
      // quiet: повторный refresh без вспышки таблицы/фильтров.
      const quiet = options?.quiet === true && hasLoadedRef.current;
      loadingRef.current = true;
      if (!quiet) setLoading(true);
      setError(null);
      try {
        const res = await api.listLogs(buildFilters(targetPage));
        if (request !== logsRequest.current) return null;
        setLogs(res.items);
        setTotal(res.total);
        markLoaded();
        return res;
      } catch (err) {
        if (request !== logsRequest.current) return null;
        markLoaded();
        setError(
          err instanceof ApiError ? err.message : "Не удалось загрузить журнал",
        );
        return null;
      } finally {
        if (request === logsRequest.current) {
          loadingRef.current = false;
          if (!quiet) setLoading(false);
        }
      }
    },
    [buildFilters, page],
  );

  const handleRefresh = async () => {
    if (loadingRef.current) return;
    setRefreshNotice(null);
    const before = logsPageFingerprint(logs, total);
    const res = await loadLogs(page, { quiet: true });
    if (!res) return;
    const changed = logsPageFingerprint(res.items, res.total) !== before;
    setRefreshNotice(changed ? "Журнал обновлён." : "Обновлений нет");
  };

  // Автоскрытие статуса refresh — без FlashAlert в потоке (иначе дергается thead).
  useEffect(() => {
    if (!refreshNotice) return;
    const timer = window.setTimeout(() => setRefreshNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [refreshNotice]);

  // Смена фильтров — сразу с первой страницы.
  useEffect(() => {
    setPage(1);
  }, [
    debouncedSearch,
    operation,
    statusFilter,
    debouncedActor,
    debouncedResourceId,
    perPage,
  ]);

  useEffect(() => {
    void loadLogs(page);
  }, [loadLogs, page]);

  const handleResetFilters = () => {
    setSearch("");
    setDebouncedSearch("");
    setOperation("");
    setStatusFilter("");
    setActorFilter("");
    setDebouncedActor("");
    setResourceIdInput("");
    setDebouncedResourceId("");
    setPage(1);
  };

  const handleExport = async (format: "csv" | "json") => {
    setExporting(true);
    setError(null);
    try {
      await api.exportLogs(format, buildFilters(1));
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Не удалось экспортировать журнал",
      );
    } finally {
      setExporting(false);
    }
  };

  const handlePageChange = (nextPage: number) => {
    setPage(nextPage);
    // К началу списка: nearest не поднимает, если низ карточки уже в кадре.
    cardRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  };

  const handlePerPageChange = (nextPerPage: number) => {
    setPerPage(nextPerPage);
    try {
      window.localStorage.setItem("logsPerPage", String(nextPerPage));
    } catch {
      // Игнорируем ограничения localStorage в приватном режиме
    }
    setPage(1);
  };

  return (
    <section ref={cardRef} className="card card-scroll-anchor">
      <div className="section-head">
        <div>
          <p className="eyebrow">История изменений</p>
          <h1>Журнал операций</h1>
          <p className="subtitle">
            История создания кампаний, правок потоков и массовых операций с
            фильтрацией, экспортом и откатом в черновик редактора.
          </p>
        </div>
        <div className="btn-row logs-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void handleExport("csv")}
            disabled={exporting}
          >
            Экспорт CSV
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void handleExport("json")}
            disabled={exporting}
          >
            Экспорт JSON
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-stable"
            onClick={() => void handleRefresh()}
            disabled={blockFilters}
          >
            Обновить
          </button>
          {refreshNotice && (
            <span
              className="meta-pill logs-refresh-feedback"
              role="status"
              aria-live="polite"
            >
              {refreshNotice}
            </span>
          )}
        </div>
      </div>

      <div
        className="form-grid"
        style={{
          marginBottom: "1rem",
          paddingBottom: "1rem",
          borderBottom: "1px solid var(--line-soft)",
        }}
      >
        <div className="field">
          <label htmlFor="log-search">Поиск (описание / операция)</label>
          <input
            id="log-search"
            type="text"
            placeholder="Например: Geo, 18001, PUSH…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            disabled={blockFilters}
          />
        </div>
        <div className="field">
          <label htmlFor="log-op">Тип операции</label>
          <select
            id="log-op"
            value={operation}
            onChange={(e) => setOperation(e.target.value)}
            disabled={blockFilters}
          >
            <option value="">Все типы операций</option>
            {operationOptions.map((name) => (
              <option key={name} value={name}>
                {operationLabel(name)}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="log-status">Статус</label>
          <select
            id="log-status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            disabled={blockFilters}
          >
            <option value="">Все статусы</option>
            <option value="success">success</option>
            <option value="error">error</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="log-actor">Оператор (actor)</label>
          <Autocomplete
            id="log-actor"
            value={actorFilter}
            allowCustom
            placeholder="Все операторы"
            disabled={blockFilters}
            onValueChange={setActorFilter}
            options={[...new Set(["anonymous", ...actors])].map((name) => ({
              value: name,
              label: name,
            }))}
          />
        </div>
        <div className="field">
          <label htmlFor="log-resource-id">ID ресурса</label>
          <input
            id="log-resource-id"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            placeholder="Часть ID кампании/потока"
            value={resourceIdInput}
            onChange={(e) =>
              setResourceIdInput(e.target.value.replace(/\D/g, ""))
            }
            disabled={blockFilters}
          />
        </div>
        <div className="field" style={{ justifyContent: "flex-end" }}>
          <div className="btn-row">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleResetFilters}
              disabled={blockFilters || !hasDraftFilters}
            >
              Сбросить
            </button>
          </div>
        </div>
      </div>

      {error && (
        <FlashAlert
          variant="danger"
          message={error}
          onDismiss={() => setError(null)}
        />
      )}

      {logs.length === 0 ? (
        hasLoaded ? (
          <p className="empty-state">{emptyStateMessage}</p>
        ) : null
      ) : (
        <>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Время</th>
                  <th>Оператор</th>
                  <th>Операция</th>
                  <th>Ресурс</th>
                  <th>Статус</th>
                  <th>Описание и diff «было → стало»</th>
                  <th>Откат</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((row) => {
                  const diffList = asOfferDiffList(row.details);
                  const campaignId =
                    typeof row.details?.campaign_id === "number"
                      ? row.details.campaign_id
                      : null;
                  const streamId =
                    typeof row.details?.stream_id === "number"
                      ? row.details.stream_id
                      : row.resource_type === "stream"
                        ? row.resource_id
                        : null;
                  const beforeOffers = asSnapshotOffers(row.details?.before);
                  const afterOffers = asSnapshotOffers(row.details?.after);
                  const canRollback =
                    Boolean(onRollbackToSnapshot) &&
                    campaignId !== null &&
                    streamId !== null &&
                    (beforeOffers.length > 0 || afterOffers.length > 0);

                  return (
                    <tr key={row.id}>
                      <td className="mono-id">#{row.id}</td>
                      <td className="muted-cell">
                        {new Date(row.created_at).toLocaleString("ru-RU")}
                      </td>
                      <td className="nowrap">
                        <span className="tag">{row.actor || "anonymous"}</span>
                      </td>
                      <td className="nowrap" title={row.operation}>
                        {operationLabel(row.operation)}
                      </td>
                      <td className="nowrap">
                        {row.resource_type}
                        {row.resource_id !== null ? ` #${row.resource_id}` : ""}
                      </td>
                      <td>
                        <span
                          className={`status-badge ${
                            row.status === "success"
                              ? "status-success"
                              : "status-danger"
                          }`}
                        >
                          {operationStatusLabel(row.status)}
                        </span>
                      </td>
                      <td>
                        <div>{row.summary}</div>
                        {diffList.length > 0 && (
                          <ul className="diff-list">
                            {diffList.map((d) => (
                              <li
                                key={d.offer_id}
                                className={`diff-item diff-${d.change}`}
                              >
                                <span className="mono-id">#{d.offer_id}</span>{" "}
                                <span>{d.name}:</span>{" "}
                                {d.change === "added" && (
                                  <span className="status-badge status-success">
                                    + {d.after_share ?? 0}%
                                  </span>
                                )}
                                {d.change === "removed" && (
                                  <span className="status-badge status-danger">
                                    − {d.before_share ?? 0}% → 0%
                                  </span>
                                )}
                                {d.change === "changed" && (
                                  <span>
                                    {d.before_share ?? 0}% →{" "}
                                    <strong>{d.after_share ?? 0}%</strong>
                                  </span>
                                )}
                                {d.change === "unchanged" && (
                                  <span className="muted-cell">
                                    {d.after_share ?? 0}% (без изм.)
                                  </span>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                      <td>
                        {canRollback && onRollbackToSnapshot ? (
                          <div
                            className="btn-row"
                            style={{
                              flexDirection: "column",
                              alignItems: "stretch",
                              gap: "0.35rem",
                            }}
                          >
                            {beforeOffers.length > 0 && (
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm nowrap"
                                title="Откатить поток к состоянию «было»"
                                onClick={() =>
                                  onRollbackToSnapshot({
                                    logId: row.id,
                                    campaignId: campaignId!,
                                    streamId: streamId!,
                                    label: "было",
                                    offers: beforeOffers,
                                  })
                                }
                              >
                                К «было»
                              </button>
                            )}
                            {afterOffers.length > 0 && (
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm nowrap"
                                title="Загрузить снимок «стало» в черновик"
                                onClick={() =>
                                  onRollbackToSnapshot({
                                    logId: row.id,
                                    campaignId: campaignId!,
                                    streamId: streamId!,
                                    label: "стало",
                                    offers: afterOffers,
                                  })
                                }
                              >
                                К «стало»
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="muted-cell">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <Pagination
            totalItems={total}
            page={page}
            perPage={perPage}
            disabled={loading}
            onPageChange={handlePageChange}
            onPerPageChange={handlePerPageChange}
            ariaLabel="Навигация по страницам журнала"
            perPageAriaLabel="Записей журнала на странице"
          />
        </>
      )}
    </section>
  );
}

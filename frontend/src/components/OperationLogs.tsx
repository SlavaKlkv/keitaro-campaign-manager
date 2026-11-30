import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type LogsQueryFilters } from "../api/client";
import { FlashAlert } from "./FlashAlert";
import type {
  OfferDiffEntry,
  OperationLogItem,
  PendingRollback,
  SnapshotOfferEntry,
} from "../types";
import { operationStatusLabel } from "../utils/statusLabels";
import { Autocomplete } from "./Autocomplete";
import { Pagination, readSavedPerPage } from "./Pagination";

interface OperationLogsProps {
  onRollbackToSnapshot?: (rollback: PendingRollback) => void;
}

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

/** Просмотр журнала операций из PostgreSQL с фильтрами, пагинацией, экспортом и откатом к снимку. */
export function OperationLogs({ onRollbackToSnapshot }: OperationLogsProps) {
  const [actors, setActors] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    void api
      .listLogActors()
      .then((items) => {
        if (!cancelled) setActors(items);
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
  // Визуальный busy с задержкой: быстрый ответ не дёргает кнопку.
  const [busyVisible, setBusyVisible] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [operation, setOperation] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [actorFilter, setActorFilter] = useState("");
  const [resourceIdInput, setResourceIdInput] = useState("");
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(() =>
    readSavedPerPage("logsPerPage", 20),
  );
  const cardRef = useRef<HTMLElement | null>(null);
  const hasLoadedRef = useRef(false);
  const busyDelayRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hasActiveFilters = Boolean(
    search.trim() ||
      operation.trim() ||
      statusFilter ||
      actorFilter.trim() ||
      resourceIdInput.trim(),
  );
  const emptyStateMessage = hasActiveFilters
    ? "Записей по текущим фильтрам нет."
    : "Журнал пуст.";
  // На повторных запросах не блокируем фильтры жёстким disabled — меньше визуального дёрганья.
  const blockFilters = loading && !hasLoaded;

  const buildFilters = useCallback(
    (currentPage: number): LogsQueryFilters => {
      const resourceId = resourceIdInput.trim();
      return {
        limit: perPage,
        offset: (currentPage - 1) * perPage,
        search: search.trim() || undefined,
        operation: operation.trim() || undefined,
        status: statusFilter || undefined,
        actor: actorFilter.trim() || undefined,
        resourceId: /^\d+$/.test(resourceId) ? resourceId : undefined,
      };
    },
    [perPage, search, operation, statusFilter, actorFilter, resourceIdInput],
  );

  const logsRequest = useRef(0);
  useEffect(
    () => () => {
      logsRequest.current += 1;
      if (busyDelayRef.current !== null) {
        clearTimeout(busyDelayRef.current);
        busyDelayRef.current = null;
      }
    },
    [],
  );

  const markLoaded = () => {
    hasLoadedRef.current = true;
    setHasLoaded(true);
  };

  const clearBusyDelay = () => {
    if (busyDelayRef.current !== null) {
      clearTimeout(busyDelayRef.current);
      busyDelayRef.current = null;
    }
  };

  const loadLogs = useCallback(
    async (targetPage = page) => {
      const request = ++logsRequest.current;
      setLoading(true);
      setError(null);
      clearBusyDelay();
      // Первая загрузка — сразу; refresh — busy только если запрос затянулся.
      if (hasLoadedRef.current) {
        busyDelayRef.current = setTimeout(() => {
          if (request === logsRequest.current) setBusyVisible(true);
        }, 220);
      } else {
        setBusyVisible(true);
      }
      try {
        const res = await api.listLogs(buildFilters(targetPage));
        if (request !== logsRequest.current) return;
        setLogs(res.items);
        setTotal(res.total);
        markLoaded();
      } catch (err) {
        if (request !== logsRequest.current) return;
        markLoaded();
        setError(
          err instanceof ApiError ? err.message : "Не удалось загрузить журнал",
        );
      } finally {
        if (request === logsRequest.current) {
          clearBusyDelay();
          setLoading(false);
          setBusyVisible(false);
        }
      }
    },
    [buildFilters, page],
  );

  useEffect(() => {
    void loadLogs(page);
  }, [loadLogs, page]);

  const handleApplyFilters = () => {
    setPage(1);
    void loadLogs(1);
  };

  const handleResetFilters = () => {
    setSearch("");
    setOperation("");
    setStatusFilter("");
    setActorFilter("");
    setResourceIdInput("");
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
    cardRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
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
    <section ref={cardRef} className="card">
      <div className="section-head">
        <div>
          <p className="eyebrow">История изменений</p>
          <h1>Журнал операций</h1>
          <p className="subtitle">
            История создания кампаний, правок потоков и массовых операций с
            фильтрацией, экспортом и откатом в черновик редактора.
          </p>
        </div>
        <div className="btn-row">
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
            className={`btn btn-secondary${busyVisible ? " btn-soft-busy" : ""}`}
            onClick={() => {
              if (loading) return;
              void loadLogs(page);
            }}
            disabled={blockFilters}
            aria-busy={busyVisible}
            aria-disabled={loading}
          >
            Обновить
          </button>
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
            onKeyDown={(e) => {
              if (e.key === "Enter") handleApplyFilters();
            }}
          />
        </div>
        <div className="field">
          <label htmlFor="log-op">Тип операции</label>
          <select
            id="log-op"
            value={operation}
            onChange={(e) => setOperation(e.target.value)}
          >
            <option value="">Все типы операций</option>
            {[
              "campaign.create",
              "campaign.update",
              "campaign.enable",
              "campaign.disable",
              "stream.create",
              "stream.update",
              "stream.delete",
              "stream.enable",
              "stream.disable",
              "stream.reorder",
              "stream.offers.update",
              "bulk.campaign.create",
              "bulk.campaign.clone",
              "bulk.campaign.enable",
              "bulk.campaign.disable",
              "bulk.campaign.align",
              "bulk.stream.update",
              "bulk.offer.replace",
              "bulk.domain.swap",
              "template.create",
              "template.delete",
              "health.notify",
            ].map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="log-status">Статус</label>
          <select
            id="log-status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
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
            onKeyDown={(e) => {
              if (e.key === "Enter") handleApplyFilters();
            }}
          />
        </div>
        <div className="field" style={{ justifyContent: "flex-end" }}>
          <div className="btn-row">
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleApplyFilters}
              disabled={blockFilters}
            >
              Применить
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleResetFilters}
              disabled={blockFilters}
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
                      <td>
                        <code>{row.operation}</code>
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

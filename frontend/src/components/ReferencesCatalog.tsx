import { useMemo, useRef, useState } from "react";
import { api, ApiError } from "../api/client";
import type {
  MetaResponse,
  OfferDetailResponse,
  OfferUsageResponse,
} from "../types";
import { Pagination, readSavedPerPage } from "./Pagination";

type RefSection = "offers" | "groups" | "domains" | "traffic_sources";

interface ReferencesCatalogProps {
  meta: MetaResponse | null;
  metaLoading: boolean;
  metaError: string | null;
  onReloadMeta: (refresh?: boolean) => void;
  onOpenInEditor: (campaignId: number) => void;
}

/** Справочники Keitaro (только чтение): офферы, группы кампаний, домены и источники трафика. */
export function ReferencesCatalog({
  meta,
  metaLoading,
  metaError,
  onReloadMeta,
  onOpenInEditor,
}: ReferencesCatalogProps) {
  const [section, setSection] = useState<RefSection>("offers");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(() =>
    readSavedPerPage("referencesPerPage", 20)
  );
  const cardRef = useRef<HTMLElement | null>(null);

  const [selectedOfferId, setSelectedOfferId] = useState<number | null>(null);
  const [offerDetail, setOfferDetail] = useState<OfferDetailResponse | null>(
    null
  );
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [usageOfferId, setUsageOfferId] = useState<number | null>(null);
  const [offerUsage, setOfferUsage] = useState<OfferUsageResponse | null>(null);
  const [usageLoading, setUsageLoading] = useState(false);
  const [usageError, setUsageError] = useState<string | null>(null);

  const q = query.trim().toLowerCase();

  const filteredOffers = useMemo(() => {
    if (!meta) return [];
    if (!q) return meta.offers;
    return meta.offers.filter(
      (offer) =>
        String(offer.id).includes(q) ||
        offer.name.toLowerCase().includes(q) ||
        (offer.group && offer.group.toLowerCase().includes(q)) ||
        offer.country.some((c) => c.toLowerCase().includes(q))
    );
  }, [meta, q]);

  const filteredGroups = useMemo(() => {
    if (!meta) return [];
    if (!q) return meta.groups;
    return meta.groups.filter(
      (group) =>
        String(group.id).includes(q) ||
        group.name.toLowerCase().includes(q) ||
        (group.type && group.type.toLowerCase().includes(q))
    );
  }, [meta, q]);

  const filteredDomains = useMemo(() => {
    if (!meta) return [];
    if (!q) return meta.domains;
    return meta.domains.filter(
      (domain) =>
        String(domain.id).includes(q) ||
        domain.name.toLowerCase().includes(q) ||
        (domain.status && domain.status.toLowerCase().includes(q))
    );
  }, [meta, q]);

  const filteredSources = useMemo(() => {
    if (!meta) return [];
    if (!q) return meta.traffic_sources;
    return meta.traffic_sources.filter(
      (src) =>
        String(src.id).includes(q) ||
        src.name.toLowerCase().includes(q) ||
        (src.template_name && src.template_name.toLowerCase().includes(q))
    );
  }, [meta, q]);

  const handleLoadOfferDetail = async (offerId: number) => {
    if (selectedOfferId === offerId && offerDetail && !detailError) {
      setSelectedOfferId(null);
      setOfferDetail(null);
      return;
    }
    setSelectedOfferId(offerId);
    setOfferDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    try {
      const data = await api.getOffer(offerId);
      setOfferDetail(data);
    } catch (err) {
      setDetailError(
        err instanceof ApiError
          ? err.message
          : "Не удалось загрузить детали оффера"
      );
    } finally {
      setDetailLoading(false);
    }
  };

  const handleLoadOfferUsage = async (offerId: number) => {
    if (usageOfferId === offerId && offerUsage && !usageError) {
      setUsageOfferId(null);
      setOfferUsage(null);
      return;
    }
    setUsageOfferId(offerId);
    setOfferUsage(null);
    setUsageError(null);
    setUsageLoading(true);
    try {
      const data = await api.getOfferUsage(offerId);
      setOfferUsage(data);
    } catch (err) {
      setUsageError(
        err instanceof ApiError
          ? err.message
          : "Не удалось проверить использование оффера"
      );
    } finally {
      setUsageLoading(false);
    }
  };

  const switchSection = (next: RefSection) => {
    setSection(next);
    setQuery("");
    setPage(1);
  };

  const activeTotal = useMemo(() => {
    switch (section) {
      case "offers":
        return filteredOffers.length;
      case "groups":
        return filteredGroups.length;
      case "domains":
        return filteredDomains.length;
      case "traffic_sources":
        return filteredSources.length;
    }
  }, [
    section,
    filteredOffers.length,
    filteredGroups.length,
    filteredDomains.length,
    filteredSources.length,
  ]);

  const totalPages = Math.max(1, Math.ceil(activeTotal / perPage));
  const safePage = Math.min(page, totalPages);
  const startIndex = (safePage - 1) * perPage;

  const pagedOffers = useMemo(
    () => filteredOffers.slice(startIndex, startIndex + perPage),
    [filteredOffers, startIndex, perPage]
  );
  const pagedGroups = useMemo(
    () => filteredGroups.slice(startIndex, startIndex + perPage),
    [filteredGroups, startIndex, perPage]
  );
  const pagedDomains = useMemo(
    () => filteredDomains.slice(startIndex, startIndex + perPage),
    [filteredDomains, startIndex, perPage]
  );
  const pagedSources = useMemo(
    () => filteredSources.slice(startIndex, startIndex + perPage),
    [filteredSources, startIndex, perPage]
  );

  const handlePageChange = (nextPage: number) => {
    setPage(nextPage);
    cardRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };

  const handlePerPageChange = (nextPerPage: number) => {
    setPerPage(nextPerPage);
    try {
      window.localStorage.setItem("referencesPerPage", String(nextPerPage));
    } catch {
      // Игнорируем ограничения localStorage в приватном режиме
    }
    setPage(1);
  };

  const formatPayout = (offer: OfferDetailResponse) => {
    if (offer.payout_value === null || offer.payout_value === undefined) {
      return "—";
    }
    const parts = [String(offer.payout_value)];
    if (offer.payout_currency) parts.push(offer.payout_currency);
    if (offer.payout_type) parts.push(`(${offer.payout_type})`);
    return parts.join(" ");
  };

  const renderStateBadge = (state?: string | null) => {
    if (!state) return <span className="muted-cell">—</span>;
    const badgeClass =
      state === "active"
        ? "status-success"
        : state === "disabled" || state === "archived"
          ? "status-warning"
          : "";
    return <span className={`status-badge ${badgeClass}`}>{state}</span>;
  };

  return (
    <div className="stack">
      <section ref={cardRef} className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">Только чтение</p>
            <h1 className="page-title">Справочники Keitaro</h1>
            <p className="muted-copy">
              Офферы, группы кампаний, домены и источники трафика из{" "}
              <code>GET /offers</code>, <code>GET /offers/{"{id}"}</code>,{" "}
              <code>GET /groups?type=campaigns</code>, <code>GET /domains</code>{" "}
              и <code>GET /traffic_sources</code>.
            </p>
          </div>
          <div className="btn-row">
            {meta?.cached_at && (
              <span className="meta-pill">
                {meta.cached ? "Кэш" : "Обновлено"}:{" "}
                {new Date(meta.cached_at).toLocaleTimeString("ru-RU")}
              </span>
            )}
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => onReloadMeta(true)}
              disabled={metaLoading}
            >
              {metaLoading ? "Обновление…" : "Обновить справочники"}
            </button>
          </div>
        </div>

        {metaError && (
          <div className="alert alert-danger" role="alert">
            <span>{metaError}</span>
          </div>
        )}

        <div className="ref-toolbar">
          <div
            className="nav-tabs nav-tabs-scroll ref-subtabs"
            role="tablist"
            aria-label="Разделы справочников"
          >
            <button
              type="button"
              role="tab"
              aria-selected={section === "offers"}
              className={`nav-tab ${section === "offers" ? "active" : ""}`}
              onClick={() => switchSection("offers")}
            >
              Офферы ({meta?.offers.length ?? 0})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={section === "groups"}
              className={`nav-tab ${section === "groups" ? "active" : ""}`}
              onClick={() => switchSection("groups")}
            >
              Группы ({meta?.groups.length ?? 0})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={section === "domains"}
              className={`nav-tab ${section === "domains" ? "active" : ""}`}
              onClick={() => switchSection("domains")}
            >
              Домены ({meta?.domains.length ?? 0})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={section === "traffic_sources"}
              className={`nav-tab ${section === "traffic_sources" ? "active" : ""}`}
              onClick={() => switchSection("traffic_sources")}
            >
              Источники ({meta?.traffic_sources.length ?? 0})
            </button>
          </div>

          <input
            type="search"
            className="input ref-search"
            placeholder="Поиск по ID, названию…"
            aria-label="Поиск по справочнику"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
          />
        </div>

        {!meta && metaLoading && (
          <p className="empty-state">Загрузка справочников…</p>
        )}

        {meta && section === "offers" && (
          <div className="stack">
            {selectedOfferId !== null && (
              <div className="ref-detail-panel" aria-live="polite">
                <div className="ref-detail-head">
                  <strong>Карточка оффера #{selectedOfferId}</strong>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      setSelectedOfferId(null);
                      setOfferDetail(null);
                      setDetailError(null);
                    }}
                  >
                    Закрыть
                  </button>
                </div>
                {detailLoading && (
                  <p className="muted-copy">Загрузка деталей оффера…</p>
                )}
                {detailError && (
                  <div className="alert alert-danger" role="alert">
                    {detailError}
                  </div>
                )}
                {offerDetail && (
                  <dl className="result-meta">
                    <div>
                      <dt>Название</dt>
                      <dd>{offerDetail.name}</dd>
                    </div>
                    <div>
                      <dt>Статус / Тип</dt>
                      <dd>
                        {offerDetail.state ?? "—"} /{" "}
                        {offerDetail.offer_type ?? "—"}
                      </dd>
                    </div>
                    <div>
                      <dt>Выплата</dt>
                      <dd>{formatPayout(offerDetail)}</dd>
                    </div>
                    <div>
                      <dt>Страны</dt>
                      <dd>
                        {offerDetail.country.length > 0
                          ? offerDetail.country.join(", ")
                          : "—"}
                      </dd>
                    </div>
                    <div>
                      <dt>Action</dt>
                      <dd>
                        <code>{offerDetail.action_type ?? "—"}</code>
                      </dd>
                    </div>
                    <div>
                      <dt>Affiliate Network ID</dt>
                      <dd>{offerDetail.affiliate_network_id ?? "—"}</dd>
                    </div>
                    {offerDetail.action_payload && (
                      <div className="tracking-url-cell">
                        <dt>Action Payload / URL</dt>
                        <dd>
                          <code>{offerDetail.action_payload}</code>
                        </dd>
                      </div>
                    )}
                    {offerDetail.notes && (
                      <div className="tracking-url-cell">
                        <dt>Заметки</dt>
                        <dd>{offerDetail.notes}</dd>
                      </div>
                    )}
                  </dl>
                )}
              </div>
            )}

            {usageOfferId !== null && (
              <div className="ref-detail-panel" aria-live="polite">
                <div className="ref-detail-head">
                  <strong>Использование оффера #{usageOfferId}</strong>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      setUsageOfferId(null);
                      setOfferUsage(null);
                      setUsageError(null);
                    }}
                  >
                    Закрыть
                  </button>
                </div>
                {usageLoading && (
                  <p className="muted-copy">Поиск кампаний…</p>
                )}
                {usageError && (
                  <div className="alert alert-danger" role="alert">
                    {usageError}
                  </div>
                )}
                {offerUsage && (
                  <>
                    <p className="muted-copy">
                      Кампаний: <strong>{offerUsage.total_campaigns}</strong> ·
                      Потоков: <strong>{offerUsage.total_streams}</strong>
                    </p>
                    {offerUsage.usages.length === 0 ? (
                      <p className="empty-state">
                        Оффер не используется ни в одной активной кампании.
                      </p>
                    ) : (
                      <div className="table-wrap">
                        <table className="data-table">
                          <thead>
                            <tr>
                              <th>Кампания</th>
                              <th>Поток</th>
                              <th className="num-col">Доля</th>
                              <th>Статус</th>
                              <th />
                            </tr>
                          </thead>
                          <tbody>
                            {offerUsage.usages.map((u) => (
                              <tr key={`${u.campaign_id}-${u.stream_id}`}>
                                <td>
                                  <span className="mono-id">
                                    #{u.campaign_id}
                                  </span>{" "}
                                  {u.campaign_name}
                                </td>
                                <td>
                                  <span className="mono-id">
                                    #{u.stream_id}
                                  </span>{" "}
                                  {u.stream_name}
                                </td>
                                <td className="num-col">{u.share}%</td>
                                <td>{renderStateBadge(u.campaign_state)}</td>
                                <td className="nowrap">
                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-sm"
                                    onClick={() =>
                                      onOpenInEditor(u.campaign_id)
                                    }
                                  >
                                    Открыть в редакторе
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Название</th>
                    <th>Страны</th>
                    <th>Группа</th>
                    <th>Статус</th>
                    <th>Действия</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedOffers.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="muted-cell">
                        Офферы не найдены
                      </td>
                    </tr>
                  ) : (
                    pagedOffers.map((offer) => (
                      <tr key={offer.id}>
                        <td className="mono-id nowrap">#{offer.id}</td>
                        <td>{offer.name}</td>
                        <td>
                          {offer.country.length > 0 ? (
                            <span className="tag">
                              {offer.country.join(", ")}
                            </span>
                          ) : (
                            <span className="muted-cell">—</span>
                          )}
                        </td>
                        <td>
                          {offer.group ? (
                            offer.group
                          ) : offer.group_id ? (
                            <span className="mono-id">#{offer.group_id}</span>
                          ) : (
                            <span className="muted-cell">—</span>
                          )}
                        </td>
                        <td>{renderStateBadge(offer.state)}</td>
                        <td className="nowrap">
                          <div className="btn-row">
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() =>
                                void handleLoadOfferDetail(offer.id)
                              }
                            >
                              {selectedOfferId === offer.id
                                ? "Скрыть"
                                : "Подробнее"}
                            </button>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() =>
                                void handleLoadOfferUsage(offer.id)
                              }
                            >
                              Где используется
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {meta && section === "groups" && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Название</th>
                  <th>Тип</th>
                  <th>Роль</th>
                </tr>
              </thead>
              <tbody>
                {pagedGroups.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="muted-cell">
                      Группы не найдены
                    </td>
                  </tr>
                ) : (
                  pagedGroups.map((group) => (
                    <tr key={group.id}>
                      <td className="mono-id nowrap">#{group.id}</td>
                      <td>{group.name}</td>
                      <td>
                        <code>{group.type ?? "campaigns"}</code>
                      </td>
                      <td>
                        {meta.defaults.group_id === group.id ? (
                          <span className="status-badge status-success">
                            По умолчанию
                          </span>
                        ) : (
                          <span className="muted-cell">—</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {meta && section === "domains" && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Домен</th>
                  <th>SSL</th>
                  <th>Статус</th>
                  <th>Роль</th>
                </tr>
              </thead>
              <tbody>
                {pagedDomains.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="muted-cell">
                      Домены не найдены
                    </td>
                  </tr>
                ) : (
                  pagedDomains.map((domain) => (
                    <tr key={domain.id}>
                      <td className="mono-id nowrap">#{domain.id}</td>
                      <td>
                        <code>{domain.name}</code>
                      </td>
                      <td>
                        {domain.is_ssl === true ? (
                          <span className="status-badge status-success">
                            SSL
                          </span>
                        ) : domain.is_ssl === false ? (
                          <span className="status-badge status-warning">
                            HTTP
                          </span>
                        ) : (
                          <span className="muted-cell">—</span>
                        )}
                      </td>
                      <td>{renderStateBadge(domain.status ?? domain.state)}</td>
                      <td>
                        {meta.defaults.domain_id === domain.id ? (
                          <span className="status-badge status-success">
                            По умолчанию
                          </span>
                        ) : (
                          <span className="muted-cell">—</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {meta && section === "traffic_sources" && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Название</th>
                  <th>Шаблон</th>
                  <th>Статус</th>
                  <th>Роль</th>
                </tr>
              </thead>
              <tbody>
                {pagedSources.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="muted-cell">
                      Источники трафика не найдены
                    </td>
                  </tr>
                ) : (
                  pagedSources.map((src) => (
                    <tr key={src.id}>
                      <td className="mono-id nowrap">#{src.id}</td>
                      <td>{src.name}</td>
                      <td>
                        {src.template_name ? (
                          <code>{src.template_name}</code>
                        ) : (
                          <span className="muted-cell">—</span>
                        )}
                      </td>
                      <td>{renderStateBadge(src.state)}</td>
                      <td>
                        {meta.defaults.traffic_source_id === src.id ? (
                          <span className="status-badge status-success">
                            По умолчанию
                          </span>
                        ) : (
                          <span className="muted-cell">—</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {meta && (
          <Pagination
            totalItems={activeTotal}
            page={safePage}
            perPage={perPage}
            onPageChange={handlePageChange}
            onPerPageChange={handlePerPageChange}
            ariaLabel="Навигация по страницам справочника"
            perPageAriaLabel="Элементов справочника на странице"
          />
        )}
      </section>
    </div>
  );
}

import {
  OfferCatalogTable,
  GroupCatalogTable,
  DomainCatalogTable,
  SourceCatalogTable,
} from "./references/ReferenceTables";
import { useOfferDetails } from "./references/useOfferDetails";
import { OfferDetailPanel } from "./references/OfferDetailPanel";
import { OfferUsagePanel } from "./references/OfferUsagePanel";
import { useEffect, useMemo, useRef, useState } from "react";
import type { MetaResponse } from "../types";
import { FlashAlert } from "./FlashAlert";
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
  const [metaErrorHidden, setMetaErrorHidden] = useState(false);
  const [section, setSection] = useState<RefSection>("offers");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(() =>
    readSavedPerPage("referencesPerPage", 20),
  );
  const cardRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setMetaErrorHidden(false);
  }, [metaError]);

  const offerDetails = useOfferDetails();
  const { selectedOfferId, handleLoadOfferDetail, handleLoadOfferUsage } =
    offerDetails;

  const q = query.trim().toLowerCase();

  const filteredOffers = useMemo(() => {
    if (!meta) return [];
    if (!q) return meta.offers;
    return meta.offers.filter(
      (offer) =>
        String(offer.id).includes(q) ||
        offer.name.toLowerCase().includes(q) ||
        (offer.group && offer.group.toLowerCase().includes(q)) ||
        offer.country.some((c) => c.toLowerCase().includes(q)),
    );
  }, [meta, q]);

  const filteredGroups = useMemo(() => {
    if (!meta) return [];
    if (!q) return meta.groups;
    return meta.groups.filter(
      (group) =>
        String(group.id).includes(q) ||
        group.name.toLowerCase().includes(q) ||
        (group.type && group.type.toLowerCase().includes(q)),
    );
  }, [meta, q]);

  const filteredDomains = useMemo(() => {
    if (!meta) return [];
    if (!q) return meta.domains;
    return meta.domains.filter(
      (domain) =>
        String(domain.id).includes(q) ||
        domain.name.toLowerCase().includes(q) ||
        (domain.status && domain.status.toLowerCase().includes(q)),
    );
  }, [meta, q]);

  const filteredSources = useMemo(() => {
    if (!meta) return [];
    if (!q) return meta.traffic_sources;
    return meta.traffic_sources.filter(
      (src) =>
        String(src.id).includes(q) ||
        src.name.toLowerCase().includes(q) ||
        (src.template_name && src.template_name.toLowerCase().includes(q)),
    );
  }, [meta, q]);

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
    [filteredOffers, startIndex, perPage],
  );
  const pagedGroups = useMemo(
    () => filteredGroups.slice(startIndex, startIndex + perPage),
    [filteredGroups, startIndex, perPage],
  );
  const pagedDomains = useMemo(
    () => filteredDomains.slice(startIndex, startIndex + perPage),
    [filteredDomains, startIndex, perPage],
  );
  const pagedSources = useMemo(
    () => filteredSources.slice(startIndex, startIndex + perPage),
    [filteredSources, startIndex, perPage],
  );

  const handlePageChange = (nextPage: number) => {
    setPage(nextPage);
    // К началу списка: nearest не поднимает, если низ карточки уже в кадре.
    cardRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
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

  return (
    <div className="stack">
      <section ref={cardRef} className="card card-scroll-anchor">
        <div className="card-head">
          <div>
            <p className="eyebrow">Только чтение</p>
            <h1 className="page-title">Справочники Keitaro</h1>
            <p className="muted-copy">
              Офферы, группы кампаний, домены и источники трафика активного
              трекера. Просматривайте настройки оффера и проверяйте, в каких
              кампаниях он используется.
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
              className="btn btn-secondary btn-stable"
              onClick={() => onReloadMeta(true)}
              disabled={!meta && metaLoading}
            >
              Обновить справочники
            </button>
          </div>
        </div>

        {metaError && !metaErrorHidden && (
          <FlashAlert
            variant="danger"
            message={metaError}
            onDismiss={() => setMetaErrorHidden(true)}
          />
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
            <OfferDetailPanel {...offerDetails} />
            <OfferUsagePanel
              {...offerDetails}
              onOpenInEditor={onOpenInEditor}
            />

            <OfferCatalogTable
              pagedOffers={pagedOffers}
              selectedOfferId={selectedOfferId}
              handleLoadOfferDetail={handleLoadOfferDetail}
              handleLoadOfferUsage={handleLoadOfferUsage}
              emptyMessage={
                q ? "Офферы не найдены" : "Список офферов пуст."
              }
            />
          </div>
        )}

        {meta && section === "groups" && (
          <GroupCatalogTable
            defaultId={meta.defaults.group_id}
            pagedGroups={pagedGroups}
            emptyMessage={q ? "Группы не найдены" : "Список групп пуст."}
          />
        )}

        {meta && section === "domains" && (
          <DomainCatalogTable
            defaultId={meta.defaults.domain_id}
            pagedDomains={pagedDomains}
            emptyMessage={q ? "Домены не найдены" : "Список доменов пуст."}
          />
        )}

        {meta && section === "traffic_sources" && (
          <SourceCatalogTable
            defaultId={meta.defaults.traffic_source_id}
            pagedSources={pagedSources}
            emptyMessage={
              q ? "Источники трафика не найдены" : "Список источников пуст."
            }
          />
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

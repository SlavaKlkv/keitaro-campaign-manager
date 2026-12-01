import { SearchableSelect } from "./Autocomplete";
import { CampaignTemplates } from "./creator/CampaignTemplates";
import { FlashAlert } from "./FlashAlert";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { api } from "../api/client";
import type { CampaignCreateResponse, MetaResponse, OfferItem } from "../types";
import { suggestAliasFromName } from "../utils/alias";

interface CampaignCreatorProps {
  meta: MetaResponse | null;
  metaLoading: boolean;
  metaError: string | null;
  onReloadMeta: (refresh?: boolean) => void;
  onCreated: (campaign: CampaignCreateResponse) => void;
  onOpenInEditor: (campaignId: number) => void;
}

const QUICK_GEO_CODES = ["AU", "RO", "MX", "DE", "PL", "ES", "IT", "FR", "GB"];

/** Форма создания кампании с двумя потоками (Geo → Google и выбранный оффер 100%). */
export function CampaignCreator({
  meta,
  metaLoading,
  metaError,
  onReloadMeta,
  onCreated,
  onOpenInEditor,
}: CampaignCreatorProps) {
  const [name, setName] = useState("");
  const [countryCode, setCountryCode] = useState("ES");
  const [alias, setAlias] = useState("");
  const [aliasTouched, setAliasTouched] = useState(false);
  const [domainId, setDomainId] = useState<string>("");
  const [groupId, setGroupId] = useState<string>("");
  const [trafficSourceId, setTrafficSourceId] = useState<string>("");

  const [offerQuery, setOfferQuery] = useState("");
  const [selectedOffer, setSelectedOffer] = useState<OfferItem | null>(null);
  const [dropdownOpen, setDropdownOpen] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [createdResult, setCreatedResult] =
    useState<CampaignCreateResponse | null>(null);
  const [metaErrorHidden, setMetaErrorHidden] = useState(false);
  const [geoWarningDismissedKey, setGeoWarningDismissedKey] = useState<
    string | null
  >(null);

  const offerBoxRef = useRef<HTMLDivElement>(null);
  const resultCardRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!createdResult) return;
    resultCardRef.current?.scrollIntoView({
      block: "start",
      behavior: "smooth",
    });
  }, [createdResult]);

  useEffect(() => {
    setMetaErrorHidden(false);
  }, [metaError]);

  useEffect(() => {
    if (aliasTouched) return;
    setAlias(suggestAliasFromName(name));
  }, [name, aliasTouched]);

  useEffect(() => {
    if (!meta) return;
    if (!domainId && meta.defaults.domain_id) {
      setDomainId(String(meta.defaults.domain_id));
    }
    if (!groupId && meta.defaults.group_id) {
      setGroupId(String(meta.defaults.group_id));
    }
    if (!trafficSourceId && meta.defaults.traffic_source_id) {
      setTrafficSourceId(String(meta.defaults.traffic_source_id));
    }
  }, [meta, domainId, groupId, trafficSourceId]);

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        offerBoxRef.current &&
        !offerBoxRef.current.contains(event.target as Node)
      ) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  const filteredOffers = useMemo(() => {
    if (!meta) return [];
    const q = offerQuery.trim().toLowerCase();
    const list = meta.offers;
    if (!q) return list.slice(0, 60);
    return list
      .filter(
        (offer) =>
          String(offer.id).includes(q) || offer.name.toLowerCase().includes(q),
      )
      .slice(0, 60);
  }, [meta, offerQuery]);

  const handleSelectOffer = (offer: OfferItem) => {
    setSelectedOffer(offer);
    setOfferQuery(`[${offer.id}] ${offer.name}`);
    setDropdownOpen(false);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (!selectedOffer) {
      setSubmitError("Выберите оффер из выпадающего списка автокомплита.");
      return;
    }

    const cleanGeo = countryCode.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(cleanGeo)) {
      setSubmitError(
        "GEO-код должен состоять ровно из 2 латинских букв (например, AU, RO, MX).",
      );
      return;
    }

    setSubmitting(true);
    try {
      const result = await api.createCampaign({
        name: name.trim(),
        country_code: cleanGeo,
        offer_id: selectedOffer.id,
        domain_id: Number(domainId),
        group_id: Number(groupId),
        traffic_source_id: Number(trafficSourceId),
        alias: alias.trim() ? alias.trim() : null,
      });
      setCreatedResult(result);
      onCreated(result);
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : "Не удалось создать кампанию",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const prefix = meta?.campaign_name_prefix ?? "";
  const normalizedGeo = countryCode.trim().toUpperCase();
  const offerGeoMismatch = Boolean(
    selectedOffer &&
    normalizedGeo.length === 2 &&
    selectedOffer.country.length > 0 &&
    !selectedOffer.country.some(
      (c) => c.trim().toUpperCase() === normalizedGeo,
    ),
  );
  const geoMismatchKey =
    selectedOffer && offerGeoMismatch
      ? `${selectedOffer.id}:${normalizedGeo}:${selectedOffer.country.join(",")}`
      : null;

  return (
    <div className="stack">
      <section className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">Одна кампания</p>
            <h1 className="page-title">Новая кампания</h1>
            <p className="muted-copy">
              Создаёт кампанию с ротацией «По позиции» и моделью затрат CPC:
              Flow 1 перехватывает выбранный GEO и редиректит на безопасный URL,
              Flow 2 ведёт на выбранный оффер (100%).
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

        <CampaignTemplates
          payload={{
            name_pattern: name.trim(),
            country_code: countryCode.trim().toUpperCase(),
            offer_id: selectedOffer?.id ?? null,
            domain_id: domainId ? Number(domainId) : null,
            group_id: groupId ? Number(groupId) : null,
            traffic_source_id: trafficSourceId ? Number(trafficSourceId) : null,
          }}
          onApply={(p) => {
            if (typeof p.country_code === "string" && p.country_code) {
              setCountryCode(p.country_code.toUpperCase().slice(0, 2));
            }
            if (p.domain_id) setDomainId(String(p.domain_id));
            if (p.group_id) setGroupId(String(p.group_id));
            if (p.traffic_source_id)
              setTrafficSourceId(String(p.traffic_source_id));
            if (
              typeof p.name_pattern === "string" &&
              p.name_pattern &&
              !name.trim()
            ) {
              setName(p.name_pattern);
            }
            if (p.offer_id && meta) {
              const offer = meta.offers.find(
                (o) => o.id === Number(p.offer_id),
              );
              if (offer) {
                setSelectedOffer(offer);
                setOfferQuery(`[${offer.id}] ${offer.name}`);
              }
            }
          }}
          onError={setSubmitError}
        />

        <form className="form-grid" onSubmit={handleSubmit}>
          <div className="field field-span-2">
            <label htmlFor="cmp-name">Название</label>
            <input
              id="cmp-name"
              type="text"
              required
              maxLength={120}
              placeholder="Например: AU Beauty Offer Test"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            {prefix.trim() && (
              <span className="muted-copy">
                Автопрефикс из конфигурации: <code>{prefix}</code>
                {name.trim() && !name.trim().startsWith(prefix) && (
                  <>
                    {" "}
                    → итоговое имя: <code>{`${prefix}${name.trim()}`}</code>
                  </>
                )}
              </span>
            )}
          </div>

          <div className="field">
            <label htmlFor="cmp-geo">GEO</label>
            <div className="geo-row">
              <input
                id="cmp-geo"
                type="text"
                required
                maxLength={2}
                placeholder="ES"
                value={countryCode}
                onChange={(e) =>
                  setCountryCode(e.target.value.toUpperCase().slice(0, 2))
                }
              />
              <div className="geo-chips" aria-label="Быстрый выбор GEO">
                {QUICK_GEO_CODES.map((code) => (
                  <button
                    key={code}
                    type="button"
                    className={`chip-btn ${
                      countryCode === code ? "active" : ""
                    }`}
                    onClick={() => setCountryCode(code)}
                  >
                    {code}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="field">
            <label htmlFor="cmp-alias">Алиас (опционально)</label>
            <input
              id="cmp-alias"
              type="text"
              maxLength={80}
              pattern="[A-Za-z0-9_-]*"
              placeholder="Подставится из названия; пусто — случайный"
              value={alias}
              onChange={(e) => {
                setAliasTouched(true);
                setAlias(e.target.value);
              }}
            />
            {!aliasTouched && alias && (
              <span className="muted-copy">Сгенерировано по названию — можно править</span>
            )}
          </div>

          <div className="field field-span-2" ref={offerBoxRef}>
            <label htmlFor="cmp-offer">Оффер</label>
            <div className="autocomplete">
              <input
                id="cmp-offer"
                type="text"
                autoComplete="off"
                placeholder={
                  !meta && metaLoading
                    ? "Загрузка офферов из Keitaro…"
                    : "Начните вводить ID или название оффера…"
                }
                value={offerQuery}
                onFocus={() => setDropdownOpen(true)}
                onBlur={(e) => {
                  if (
                    !offerBoxRef.current?.contains(
                      e.relatedTarget as Node | null,
                    )
                  ) {
                    setDropdownOpen(false);
                  }
                }}
                onChange={(e) => {
                  setOfferQuery(e.target.value);
                  setSelectedOffer(null);
                  setDropdownOpen(true);
                }}
              />
              {selectedOffer && (
                <span className="selected-pill">
                  Выбран оффер #{selectedOffer.id}
                </span>
              )}
              {dropdownOpen && meta && (
                <ul className="autocomplete-list" role="listbox">
                  {filteredOffers.length === 0 ? (
                    <li className="autocomplete-empty">
                      {offerQuery.trim()
                        ? "Офферы не найдены"
                        : "Список офферов пуст."}
                    </li>
                  ) : (
                    filteredOffers.map((offer) => (
                      <li key={offer.id}>
                        <button
                          type="button"
                          className={`autocomplete-item ${
                            selectedOffer?.id === offer.id ? "selected" : ""
                          }`}
                          onClick={() => handleSelectOffer(offer)}
                        >
                          <span className="mono-id">#{offer.id}</span>
                          <span className="offer-title">{offer.name}</span>
                          {offer.country.length > 0 && (
                            <span className="tag">
                              {offer.country.join(", ")}
                            </span>
                          )}
                        </button>
                      </li>
                    ))
                  )}
                </ul>
              )}
            </div>
            {offerGeoMismatch &&
              selectedOffer &&
              geoMismatchKey !== geoWarningDismissedKey && (
                <FlashAlert
                  variant="warning"
                  message={`GEO оффера (${selectedOffer.country.join(", ")}) не совпадает с GEO кампании (${normalizedGeo}). Это не блокирует создание, но проверьте выбор.`}
                  onDismiss={() => setGeoWarningDismissedKey(geoMismatchKey)}
                />
              )}
          </div>

          <div className="field">
            <label htmlFor="cmp-domain">Домен</label>
            <SearchableSelect
              id="cmp-domain"
              required
              value={domainId}
              onValueChange={(value) => setDomainId(value)}
              disabled={!meta || meta.domains.length === 0}
            >
              {!meta && <option value="">Загрузка…</option>}
              {meta?.domains.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} (#{d.id})
                </option>
              ))}
            </SearchableSelect>
          </div>

          <div className="field">
            <label htmlFor="cmp-group">Группа</label>
            <SearchableSelect
              id="cmp-group"
              required
              value={groupId}
              onValueChange={(value) => setGroupId(value)}
              disabled={!meta || meta.groups.length === 0}
            >
              {!meta && <option value="">Загрузка…</option>}
              {meta?.groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} (#{g.id})
                </option>
              ))}
            </SearchableSelect>
          </div>

          <div className="field field-span-2">
            <label htmlFor="cmp-source">Источник трафика</label>
            <SearchableSelect
              id="cmp-source"
              required
              value={trafficSourceId}
              onValueChange={(value) => setTrafficSourceId(value)}
              disabled={!meta || meta.traffic_sources.length === 0}
            >
              {!meta && <option value="">Загрузка…</option>}
              {meta?.traffic_sources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} (#{s.id})
                </option>
              ))}
            </SearchableSelect>
          </div>

          {submitError && (
            <FlashAlert
              className="field-span-2"
              variant="danger"
              message={submitError}
              onDismiss={() => setSubmitError(null)}
            />
          )}

          <div className="form-actions field-span-2">
            <button
              type="submit"
              className="btn btn-primary"
              disabled={submitting || !meta}
            >
              {submitting ? "Создание кампании…" : "Создать кампанию"}
            </button>
          </div>
        </form>
      </section>

      {createdResult && (
        <section
          ref={resultCardRef}
          className="card result-card"
          aria-live="polite"
        >
          <div className="card-head">
            <div>
              <span className="status-badge status-success">
                Кампания создана
              </span>
              <h2>
                #{createdResult.id} · {createdResult.name}
              </h2>
              <p className="muted-copy">
                Алиас: <code>{createdResult.alias}</code> · GEO:{" "}
                <code>{createdResult.country_code}</code> · Потоков:{" "}
                <strong>{createdResult.streams_created}</strong>
              </p>
            </div>
            <div className="btn-row">
              {createdResult.keitaro_url && (
                <a
                  className="btn btn-secondary"
                  href={createdResult.keitaro_url}
                  target="_blank"
                  rel="noreferrer"
                >
                  VIEW IN KT ↗
                </a>
              )}
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onOpenInEditor(createdResult.id)}
              >
                Открыть в редакторе
              </button>
            </div>
          </div>

          {createdResult.tracking_url && (
            <div className="url-box">
              <span className="muted-copy">Ссылка трекинга:</span>
              <code>{createdResult.tracking_url}</code>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

import { SearchableSelect } from "../Autocomplete";
import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { api } from "../../api/client";
import { operationStatusLabel } from "../../utils/statusLabels";
import { FlashAlert } from "../FlashAlert";
import type {
  BulkCampaignCreateItem,
  BulkCampaignCreateResponse,
  MetaResponse,
} from "../../types";

interface BulkCreateTabProps {
  meta: MetaResponse | null;
  onOpenInEditor: (campaignId: number) => void;
  onReloadCampaigns: () => Promise<void>;
}

function parseBulkLines(raw: string): {
  items: BulkCampaignCreateItem[];
  error: string | null;
} {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return {
      items: [],
      error: "Введите хотя бы одну строку: Название, GEO, Offer ID",
    };
  }

  const items: BulkCampaignCreateItem[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const parts = lines[i].split(/[;,|\t]/).map((p) => p.trim());
    if (parts.length < 3) {
      return {
        items: [],
        error: `Строка ${i + 1}: ожидается формат «Название, GEO, Offer ID»`,
      };
    }
    const [name, rawGeo, rawOfferId, alias] = parts;
    const geo = rawGeo.toUpperCase();
    const offerId = Number(rawOfferId);
    if (!name) {
      return { items: [], error: `Строка ${i + 1}: пустое название кампании` };
    }
    if (!/^[A-Z]{2}$/.test(geo)) {
      return {
        items: [],
        error: `Строка ${i + 1}: некорректный GEO '${rawGeo}' (нужно 2 латинские буквы)`,
      };
    }
    if (!Number.isInteger(offerId) || offerId <= 0) {
      return {
        items: [],
        error: `Строка ${i + 1}: некорректный Offer ID '${rawOfferId}'`,
      };
    }
    items.push({
      name,
      country_code: geo,
      offer_id: offerId,
      alias: alias || null,
    });
  }
  return { items, error: null };
}

/** Вкладка пакетного создания кампаний из текстового списка или CSV. */
export function BulkCreateTab({
  meta,
  onOpenInEditor,
  onReloadCampaigns,
}: BulkCreateTabProps) {
  const [bulkText, setBulkText] = useState(
    "test_lastname_campaign1, DE, 18004\ntest_lastname_campaign2, ES, 18005"
  );
  const [domainId, setDomainId] = useState<string>("");
  const [groupId, setGroupId] = useState<string>("");
  const [trafficSourceId, setTrafficSourceId] = useState<string>("");
  const [bulkSubmitting, setBulkSubmitting] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkResultNoticeHidden, setBulkResultNoticeHidden] = useState(false);
  const [bulkResult, setBulkResult] =
    useState<BulkCampaignCreateResponse | null>(null);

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

  const handleBulkCsvUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      if (
        lines.length > 0 &&
        /name|название/i.test(lines[0]) &&
        /geo/i.test(lines[0])
      ) {
        lines.shift();
      }
      setBulkText(lines.join("\n"));
      setBulkError(null);
    } catch {
      setBulkError("Не удалось прочитать CSV-файл");
    } finally {
      event.target.value = "";
    }
  };

  const handleBulkCreate = async (e: FormEvent) => {
    e.preventDefault();
    setBulkError(null);
    setBulkResult(null);

    const parsed = parseBulkLines(bulkText);
    if (parsed.error) {
      setBulkError(parsed.error);
      return;
    }

    setBulkSubmitting(true);
    try {
      const res = await api.bulkCreateCampaigns({
        domain_id: Number(domainId),
        group_id: Number(groupId),
        traffic_source_id: Number(trafficSourceId),
        items: parsed.items,
      });
      setBulkResultNoticeHidden(false);
      setBulkResult(res);
      void onReloadCampaigns();
    } catch (err) {
      setBulkError(
        err instanceof Error ? err.message : "Ошибка пакетного создания"
      );
    } finally {
      setBulkSubmitting(false);
    }
  };

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <p className="eyebrow">Пакетное создание</p>
          <h1 className="page-title">Несколько кампаний сразу</h1>
          <p className="muted-copy">
            Вставьте список строк в формате{" "}
            <code>Название, GEO, Offer ID</code> (по одной на строке). Каждая
            строка обрабатывается независимо.
          </p>
        </div>
      </div>

      <form className="form-grid" onSubmit={handleBulkCreate}>
        <div className="field field-span-2">
          <div
            className="btn-row"
            style={{ justifyContent: "space-between", marginBottom: "0.35rem" }}
          >
            <label htmlFor="bulk-lines">Список кампаний</label>
            <label
              className="btn btn-secondary btn-sm"
              style={{ cursor: "pointer" }}
            >
              Загрузить CSV
              <input
                type="file"
                accept=".csv,.txt"
                onChange={(e) => void handleBulkCsvUpload(e)}
                style={{ display: "none" }}
              />
            </label>
          </div>
          <textarea
            id="bulk-lines"
            rows={5}
            className="bulk-textarea"
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
            placeholder={
              "test_lastname_campaign1, DE, 18004\ntest_lastname_campaign2, ES, 18005"
            }
          />
        </div>

        <div className="field">
          <label htmlFor="bulk-domain">Домен</label>
          <SearchableSelect
            id="bulk-domain"
            required
            value={domainId}
            onValueChange={(value) => setDomainId(value)}
            disabled={!meta}
          >
            {meta?.domains.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} (#{d.id})
              </option>
            ))}
          </SearchableSelect>
        </div>

        <div className="field">
          <label htmlFor="bulk-group">Группа</label>
          <SearchableSelect
            id="bulk-group"
            required
            value={groupId}
            onValueChange={(value) => setGroupId(value)}
            disabled={!meta}
          >
            {meta?.groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name} (#{g.id})
              </option>
            ))}
          </SearchableSelect>
        </div>

        <div className="field field-span-2">
          <label htmlFor="bulk-source">Источник трафика</label>
          <SearchableSelect
            id="bulk-source"
            required
            value={trafficSourceId}
            onValueChange={(value) => setTrafficSourceId(value)}
            disabled={!meta}
          >
            {meta?.traffic_sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} (#{s.id})
              </option>
            ))}
          </SearchableSelect>
        </div>

        {bulkError && (
          <FlashAlert
            className="field-span-2"
            variant="danger"
            message={bulkError}
            onDismiss={() => setBulkError(null)}
          />
        )}

        <div className="form-actions field-span-2">
          <button
            type="submit"
            className="btn btn-primary"
            disabled={bulkSubmitting || !meta}
          >
            {bulkSubmitting ? "Создание пакета…" : "Создать кампании"}
          </button>
        </div>
      </form>

      {bulkResult && (
        <div className="stack" style={{ marginTop: "1rem" }}>
          {!bulkResultNoticeHidden && (
            <FlashAlert
              variant="success"
              message={`Обработано: ${bulkResult.total} · Успешно: ${bulkResult.succeeded} · Ошибок: ${bulkResult.failed}`}
              onDismiss={() => setBulkResultNoticeHidden(true)}
            />
          )}
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Название</th>
                  <th>GEO</th>
                  <th>Оффер</th>
                  <th>Статус</th>
                  <th>Ссылки</th>
                </tr>
              </thead>
              <tbody>
                {bulkResult.results.map((r) => (
                  <tr key={r.index}>
                    <td className="mono-id">{r.index + 1}</td>
                    <td>{r.name}</td>
                    <td>{r.country_code}</td>
                    <td className="mono-id">#{r.offer_id}</td>
                    <td>
                      <span
                        className={`status-badge ${
                          r.status === "success"
                            ? "status-success"
                            : "status-danger"
                        }`}
                      >
                        {operationStatusLabel(r.status)}
                      </span>
                    </td>
                    <td>
                      {r.status === "success" && r.campaign_id ? (
                        <div className="btn-row">
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => onOpenInEditor(r.campaign_id!)}
                          >
                            Редактор #{r.campaign_id}
                          </button>
                          {r.keitaro_url && (
                            <a
                              className="btn btn-secondary btn-sm"
                              href={r.keitaro_url}
                              target="_blank"
                              rel="noreferrer"
                            >
                              VIEW IN KT ↗
                            </a>
                          )}
                        </div>
                      ) : (
                        <span className="muted-cell">{r.error}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

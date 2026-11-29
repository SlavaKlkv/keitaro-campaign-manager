import type { MetaResponse } from "../../types";

interface NewStreamFormProps {
  meta: MetaResponse | null;
  streamType: "geo_redirect" | "offers";
  name: string;
  geos: string;
  redirectUrl: string;
  offerId: string;
  busy: boolean;
  onTypeChange: (type: "geo_redirect" | "offers") => void;
  onNameChange: (value: string) => void;
  onGeosChange: (value: string) => void;
  onRedirectUrlChange: (value: string) => void;
  onOfferIdChange: (value: string) => void;
  onCreate: () => void;
  onCancel: () => void;
}

/** Форма создания нового потока (Geo-редирект или поток с оффером) внутри кампании. */
export function NewStreamForm({
  meta,
  streamType,
  name,
  geos,
  redirectUrl,
  offerId,
  busy,
  onTypeChange,
  onNameChange,
  onGeosChange,
  onRedirectUrlChange,
  onOfferIdChange,
  onCreate,
  onCancel,
}: NewStreamFormProps) {
  return (
    <div
      className="form-grid"
      style={{
        marginTop: "1rem",
        paddingTop: "1rem",
        borderTop: "1px solid var(--border-subtle)",
      }}
    >
      <div className="field">
        <label htmlFor="new-stream-type">Тип нового потока</label>
        <select
          id="new-stream-type"
          value={streamType}
          onChange={(e) => {
            const val = e.target.value as "geo_redirect" | "offers";
            onTypeChange(val);
          }}
        >
          <option value="geo_redirect">Geo-фильтр + редирект</option>
          <option value="offers">Поток с оффером</option>
        </select>
      </div>
      <div className="field">
        <label htmlFor="new-stream-name">Название потока</label>
        <input
          id="new-stream-name"
          type="text"
          value={name}
          onChange={(e) => onNameChange(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="new-stream-geos">
          GEO-фильтр (ISO через запятую
          {streamType === "offers" ? ", опционально" : ""})
        </label>
        <input
          id="new-stream-geos"
          type="text"
          value={geos}
          onChange={(e) => onGeosChange(e.target.value)}
          placeholder="DE, AT"
        />
      </div>
      {streamType === "geo_redirect" ? (
        <div className="field">
          <label htmlFor="new-stream-url">URL редиректа</label>
          <input
            id="new-stream-url"
            type="url"
            value={redirectUrl}
            onChange={(e) => onRedirectUrlChange(e.target.value)}
            placeholder="https://google.com"
          />
        </div>
      ) : (
        <div className="field">
          <label htmlFor="new-stream-offer">Стартовый оффер (100%)</label>
          <select
            id="new-stream-offer"
            value={offerId}
            onChange={(e) => onOfferIdChange(e.target.value)}
            disabled={!meta}
          >
            {meta?.offers.map((o) => (
              <option key={o.id} value={o.id}>
                #{o.id} · {o.name}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="btn-row field-span-2">
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || !name.trim()}
          onClick={onCreate}
        >
          {busy ? "Создание…" : "Создать поток"}
        </button>
        <button type="button" className="btn btn-secondary" onClick={onCancel}>
          Отмена
        </button>
      </div>
    </div>
  );
}

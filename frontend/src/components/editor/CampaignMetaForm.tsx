import { SearchableSelect } from "../Autocomplete";
import type { MetaResponse } from "../../types";

interface CampaignMetaFormProps {
  meta: MetaResponse | null;
  name: string;
  domainId: string;
  groupId: string;
  sourceId: string;
  busy: boolean;
  onNameChange: (value: string) => void;
  onDomainIdChange: (value: string) => void;
  onGroupIdChange: (value: string) => void;
  onSourceIdChange: (value: string) => void;
  onSave: () => void;
  onCancel: () => void;
}

/** Форма редактирования базовых параметров кампании (название, домен, группа, источник). */
export function CampaignMetaForm({
  meta,
  name,
  domainId,
  groupId,
  sourceId,
  busy,
  onNameChange,
  onDomainIdChange,
  onGroupIdChange,
  onSourceIdChange,
  onSave,
  onCancel,
}: CampaignMetaFormProps) {
  return (
    <div
      className="form-grid"
      style={{
        marginTop: "1rem",
        paddingTop: "1rem",
        borderTop: "1px solid var(--line-soft)",
      }}
    >
      <div className="field">
        <label htmlFor="edit-cmp-name">Название кампании</label>
        <input
          id="edit-cmp-name"
          type="text"
          value={name}
          onChange={(e) => onNameChange(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="edit-cmp-domain">Домен</label>
        <SearchableSelect
          id="edit-cmp-domain"
          value={domainId}
          onValueChange={(value) => onDomainIdChange(value)}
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
        <label htmlFor="edit-cmp-group">Группа</label>
        <SearchableSelect
          id="edit-cmp-group"
          value={groupId}
          onValueChange={(value) => onGroupIdChange(value)}
          disabled={!meta}
        >
          {meta?.groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name} (#{g.id})
            </option>
          ))}
        </SearchableSelect>
      </div>
      <div className="field">
        <label htmlFor="edit-cmp-source">Источник трафика</label>
        <SearchableSelect
          id="edit-cmp-source"
          value={sourceId}
          onValueChange={(value) => onSourceIdChange(value)}
          disabled={!meta}
        >
          {meta?.traffic_sources.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} (#{s.id})
            </option>
          ))}
        </SearchableSelect>
      </div>
      <div className="btn-row field-span-2">
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || !name.trim()}
          onClick={onSave}
        >
          {busy ? "Сохранение…" : "Сохранить параметры"}
        </button>
        <button type="button" className="btn btn-secondary" onClick={onCancel}>
          Отмена
        </button>
      </div>
    </div>
  );
}

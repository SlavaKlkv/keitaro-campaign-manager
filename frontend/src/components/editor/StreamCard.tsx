import type {
  CampaignTemplateItem,
  MetaResponse,
  OfferItem,
  StreamInfo,
} from "../../types";
import { isStreamDraftDirty } from "../../utils/weights";
import { formatFilters, type StreamState } from "./types";

interface StreamCardProps {
  stream: StreamInfo;
  streamIdx: number;
  totalStreams: number;
  streamState: StreamState | undefined;
  meta: MetaResponse | null;
  showAllOffers: boolean;
  reorderBusy: boolean;
  streamActionBusyId: number | null;
  editingStreamId: number | null;
  editStreamName: string;
  editStreamGeos: string;
  editStreamRedirectUrl: string;
  splitPresets: CampaignTemplateItem[];
  splitPresetBusy: boolean;
  onMoveStream: (index: number, delta: -1 | 1) => void;
  onToggleStreamState: (stream: StreamInfo) => void;
  onOpenStreamEdit: (stream: StreamInfo) => void;
  onCancelStreamEdit: () => void;
  onEditStreamNameChange: (value: string) => void;
  onEditStreamGeosChange: (value: string) => void;
  onEditStreamRedirectUrlChange: (value: string) => void;
  onSaveStreamEdit: (stream: StreamInfo) => void;
  onDeleteStream: (stream: StreamInfo) => void;
  onPushToKt: (streamId: number) => void;
  onCancelDraft: (streamId: number) => void;
  onShareChange: (streamId: number, offerId: number, rawValue: string) => void;
  onTogglePin: (streamId: number, offerId: number) => void;
  onBringBackOffer: (streamId: number, offerId: number) => void;
  onRemoveOffer: (streamId: number, offerId: number) => void;
  onAddQueryFocus: (streamId: number) => void;
  onAddQueryChange: (streamId: number, query: string) => void;
  onSelectOfferToAdd: (streamId: number, offer: OfferItem) => void;
  onAddOffer: (streamId: number) => void;
  onApplySplitPreset: (streamId: number, presetIdStr: string) => void;
  onSaveSplitPreset: (stream: StreamInfo) => void;
}

/** Карточка одного потока в редакторе кампании с таблицей долей, фильтрами и PUSH TO KT. */
export function StreamCard({
  stream,
  streamIdx,
  totalStreams,
  streamState: st,
  meta,
  showAllOffers,
  reorderBusy,
  streamActionBusyId,
  editingStreamId,
  editStreamName,
  editStreamGeos,
  editStreamRedirectUrl,
  splitPresets,
  splitPresetBusy,
  onMoveStream,
  onToggleStreamState,
  onOpenStreamEdit,
  onCancelStreamEdit,
  onEditStreamNameChange,
  onEditStreamGeosChange,
  onEditStreamRedirectUrlChange,
  onSaveStreamEdit,
  onDeleteStream,
  onPushToKt,
  onCancelDraft,
  onShareChange,
  onTogglePin,
  onBringBackOffer,
  onRemoveOffer,
  onAddQueryFocus,
  onAddQueryChange,
  onSelectOfferToAdd,
  onAddOffer,
  onApplySplitPreset,
  onSaveSplitPreset,
}: StreamCardProps) {
  const isLandings = stream.schema === "landings";
  const dirty = st ? isStreamDraftDirty(st.draft, st.baseline) : false;

  // SHOW ALL скрывает только уже удалённые в baseline (в т.ч. «удалён в KT»).
  // Только что снятые REMOVE в черновике всегда видны — иначе пропадает BRING BACK.
  const baselineRemovedIds = new Set(
    st ? st.baseline.filter((o) => o.removed).map((o) => o.offer_id) : []
  );
  const visibleOffers = st
    ? st.draft.filter(
        (o) =>
          showAllOffers ||
          !o.removed ||
          !baselineRemovedIds.has(o.offer_id)
      )
    : [];
  const activeSum = st
    ? st.draft
        .filter((o) => !o.removed)
        .reduce((acc, o) => acc + o.share, 0)
    : 0;

  const activeOfferIds = new Set(
    st ? st.draft.filter((o) => !o.removed).map((o) => o.offer_id) : []
  );
  const addCandidates = (meta?.offers ?? [])
    .filter((offer) => {
      if (activeOfferIds.has(offer.id)) return false;
      const q = (st?.addQuery ?? "").trim().toLowerCase();
      if (!q) return true;
      return (
        String(offer.id).includes(q) || offer.name.toLowerCase().includes(q)
      );
    })
    .slice(0, 50);

  return (
    <section className={`card ${dirty ? "dirty-card" : ""}`}>
      <div className="card-head">
        <div>
          <div className="btn-row" style={{ marginBottom: "0.375rem" }}>
            <span className="status-badge">
              {stream.type || "stream"} · {stream.schema || "unknown"}
            </span>
            <span
              className={`status-badge ${
                stream.state === "disabled"
                  ? "status-warning"
                  : "status-success"
              }`}
            >
              {stream.state === "disabled" ? "Paused" : "Active"}
            </span>
            <span className="mono-id">stream_id: {stream.id}</span>
            {dirty && (
              <span className="status-badge status-warning">
                Несохранённые изменения
              </span>
            )}
          </div>
          <h2 className="stream-title">
            Stream: {stream.name}
            {stream.position !== null && stream.position !== undefined
              ? ` (#${stream.position})`
              : ""}
          </h2>
          <p className="muted-copy">{formatFilters(stream.filters)}</p>
        </div>

        <div className="btn-row">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            title="Поднять поток выше (position)"
            disabled={
              reorderBusy ||
              streamIdx === 0 ||
              streamActionBusyId === stream.id
            }
            onClick={() => onMoveStream(streamIdx, -1)}
          >
            ↑
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            title="Опустить поток ниже (position)"
            disabled={
              reorderBusy ||
              streamIdx === totalStreams - 1 ||
              streamActionBusyId === stream.id
            }
            onClick={() => onMoveStream(streamIdx, 1)}
          >
            ↓
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={streamActionBusyId === stream.id}
            onClick={() => onToggleStreamState(stream)}
          >
            {stream.state === "disabled" ? "Включить" : "Пауза"}
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={streamActionBusyId === stream.id}
            onClick={() =>
              editingStreamId === stream.id
                ? onCancelStreamEdit()
                : onOpenStreamEdit(stream)
            }
          >
            {editingStreamId === stream.id ? "Скрыть" : "Изменить"}
          </button>
          <button
            type="button"
            className="btn btn-danger btn-sm"
            disabled={streamActionBusyId === stream.id}
            onClick={() => onDeleteStream(stream)}
          >
            Удалить
          </button>
          {isLandings && st && (dirty || st.pushing) && (
            <>
              <button
                type="button"
                className="btn btn-primary"
                disabled={
                  Boolean(st.validationError) ||
                  st.pushing ||
                  activeSum !== 100
                }
                onClick={() => onPushToKt(stream.id)}
              >
                {st.pushing ? "Отправка…" : "PUSH TO KT"}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={st.pushing}
                onClick={() => onCancelDraft(stream.id)}
              >
                CANCEL
              </button>
            </>
          )}
        </div>
      </div>

      {editingStreamId === stream.id && (
        <div
          className="form-grid"
          style={{
            marginBottom: "1rem",
            paddingBottom: "1rem",
            borderBottom: "1px solid var(--line-soft)",
          }}
        >
          <div className="field">
            <label htmlFor={`stream-name-${stream.id}`}>Название потока</label>
            <input
              id={`stream-name-${stream.id}`}
              type="text"
              value={editStreamName}
              onChange={(e) => onEditStreamNameChange(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor={`stream-geos-${stream.id}`}>
              GEO-фильтр (ISO через запятую, пусто — убрать)
            </label>
            <input
              id={`stream-geos-${stream.id}`}
              type="text"
              value={editStreamGeos}
              onChange={(e) => onEditStreamGeosChange(e.target.value)}
              placeholder="DE, AT"
            />
          </div>
          {!isLandings && (
            <div className="field field-span-2">
              <label htmlFor={`stream-url-${stream.id}`}>URL редиректа</label>
              <input
                id={`stream-url-${stream.id}`}
                type="url"
                value={editStreamRedirectUrl}
                onChange={(e) => onEditStreamRedirectUrlChange(e.target.value)}
              />
            </div>
          )}
          <div className="btn-row field-span-2">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={
                streamActionBusyId === stream.id || !editStreamName.trim()
              }
              onClick={() => onSaveStreamEdit(stream)}
            >
              Сохранить поток
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onCancelStreamEdit}
            >
              Отмена
            </button>
          </div>
        </div>
      )}

      {!isLandings ? (
        <div className="url-box">
          <span className="muted-copy">
            Действие ({stream.action_type || "redirect"}):
          </span>
          <code>{stream.action_payload || "—"}</code>
        </div>
      ) : st ? (
        <div className="stack">
          {st.rollbackNotice && (
            <div className="alert alert-warning" role="status">
              {st.rollbackNotice}
            </div>
          )}
          {st.validationError && (
            <div className="alert alert-danger" role="alert">
              {st.validationError}
            </div>
          )}
          {st.pushError && (
            <div className="alert alert-danger" role="alert">
              <strong>Ошибка PUSH TO KT:</strong> {st.pushError}. Черновик
              сохранён.
            </div>
          )}
          {st.pushSuccess && (
            <div className="alert alert-success" role="status">
              {st.pushSuccess}
            </div>
          )}

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Offer</th>
                  <th className="col-share">
                    Share (сумма: {activeSum}%)
                  </th>
                  <th className="col-actions">Actions</th>
                </tr>
              </thead>
              <tbody>
                {visibleOffers.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="muted-copy">
                      Нет отображаемых офферов.
                    </td>
                  </tr>
                ) : (
                  visibleOffers.map((offer) => (
                    <tr
                      key={offer.offer_id}
                      className={offer.removed ? "row-removed" : ""}
                    >
                      <td>
                        <div className="offer-cell">
                          <span className="mono-id">#{offer.offer_id}</span>
                          <span>{offer.name}</span>
                          {offer.removed && (
                            <span className="tag">(removed)</span>
                          )}
                          {offer.removed && offer.removedExternally && (
                            <span className="status-badge status-warning">
                              удалён в KT
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        <div className="share-cell">
                          <input
                            type="number"
                            min={0}
                            max={100}
                            disabled={offer.removed || st.pushing}
                            aria-label={`Доля для оффера ${offer.name}`}
                            className="share-input"
                            value={offer.share}
                            onChange={(e) =>
                              onShareChange(
                                stream.id,
                                offer.offer_id,
                                e.target.value
                              )
                            }
                          />
                          <span className="muted-copy">%</span>
                          <button
                            type="button"
                            disabled={offer.removed || st.pushing}
                            aria-label={
                              offer.pinned
                                ? `Открепить долю ${offer.name}`
                                : `Закрепить долю ${offer.name}`
                            }
                            title={
                              offer.pinned
                                ? "Доля закреплена (Pin)"
                                : "Закрепить долю (Pin)"
                            }
                            aria-pressed={offer.pinned}
                            className={`pin-btn ${
                              offer.pinned ? "pinned" : ""
                            }`}
                            onClick={() =>
                              onTogglePin(stream.id, offer.offer_id)
                            }
                          >
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                              <path d="M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
                            </svg>
                          </button>
                        </div>
                      </td>
                      <td>
                        {offer.removed ? (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={st.pushing}
                            onClick={() =>
                              onBringBackOffer(stream.id, offer.offer_id)
                            }
                          >
                            BRING BACK
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            disabled={st.pushing}
                            onClick={() =>
                              onRemoveOffer(stream.id, offer.offer_id)
                            }
                          >
                            REMOVE
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="add-offer-row">
            <div className="autocomplete">
              <input
                type="text"
                className="inline-input"
                placeholder="Поиск оффера по ID или названию…"
                aria-label="Поиск оффера для добавления в поток"
                disabled={st.pushing}
                value={st.addQuery}
                onFocus={() => {
                  if (!st.pushing) {
                    onAddQueryFocus(stream.id);
                  }
                }}
                onChange={(e) => onAddQueryChange(stream.id, e.target.value)}
              />
              {st.addDropdownOpen && !st.pushing && meta && (
                <ul className="autocomplete-list" role="listbox">
                  {addCandidates.length === 0 ? (
                    <li className="autocomplete-empty">
                      Подходящие офферы не найдены
                    </li>
                  ) : (
                    addCandidates.map((offer) => (
                      <li key={offer.id}>
                        <button
                          type="button"
                          className="autocomplete-item"
                          onClick={() => onSelectOfferToAdd(stream.id, offer)}
                        >
                          <span className="mono-id">#{offer.id}</span>
                          <span className="offer-title">{offer.name}</span>
                        </button>
                      </li>
                    ))
                  )}
                </ul>
              )}
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!st.selectedToAdd || st.pushing}
              onClick={() => onAddOffer(stream.id)}
            >
              ADD
            </button>
          </div>

          <div className="btn-row" style={{ flexWrap: "wrap" }}>
            <select
              aria-label="Применить пресет сплита"
              value=""
              disabled={st.pushing || splitPresets.length === 0}
              onChange={(e) => {
                if (e.target.value) {
                  onApplySplitPreset(stream.id, e.target.value);
                }
              }}
            >
              <option value="">
                {splitPresets.length === 0
                  ? "Нет сохранённых пресетов сплита"
                  : "Применить пресет сплита…"}
              </option>
              {splitPresets.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={splitPresetBusy || st.pushing || activeSum !== 100}
              onClick={() => onSaveSplitPreset(stream)}
            >
              Сохранить сплит как пресет
            </button>
            <span className="muted-copy" style={{ fontSize: "0.78rem" }}>
              Хоткеи: Cmd/Ctrl+S — PUSH TO KT · Esc — CANCEL
            </span>
          </div>
        </div>
      ) : null}
    </section>
  );
}

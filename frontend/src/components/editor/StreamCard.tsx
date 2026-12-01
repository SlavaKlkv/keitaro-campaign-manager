import { SearchableSelect } from "../Autocomplete";
import { StreamOfferTable } from "./StreamOfferTable";
import { FlashAlert } from "../FlashAlert";
import { useEffect, useRef } from "react";
import type {
  CampaignTemplateItem,
  MetaResponse,
  OfferItem,
  StreamInfo,
} from "../../types";
import { entityStateLabel } from "../../utils/statusLabels";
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
  onPushToKt: (streamId: number) => void;
  onCancelDraft: (streamId: number) => void;
  onShareChange: (streamId: number, offerId: number, rawValue: string) => void;
  onTogglePin: (streamId: number, offerId: number) => void;
  onBringBackOffer: (streamId: number, offerId: number) => void;
  onRemoveOffer: (streamId: number, offerId: number) => void;
  onAddQueryFocus: (streamId: number) => void;
  onAddDropdownClose: (streamId: number) => void;
  onAddQueryChange: (streamId: number, query: string) => void;
  onSelectOfferToAdd: (streamId: number, offer: OfferItem) => void;
  onAddOffer: (streamId: number) => void;
  onApplySplitPreset: (streamId: number, presetIdStr: string) => void;
  onSaveSplitPreset: (stream: StreamInfo) => void;
  onDismissFlash: (
    streamId: number,
    field: "pushSuccess" | "pushError" | "rollbackNotice" | "validationError",
  ) => void;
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
  onPushToKt,
  onCancelDraft,
  onShareChange,
  onTogglePin,
  onBringBackOffer,
  onRemoveOffer,
  onAddQueryFocus,
  onAddDropdownClose,
  onAddQueryChange,
  onSelectOfferToAdd,
  onAddOffer,
  onApplySplitPreset,
  onSaveSplitPreset,
  onDismissFlash,
}: StreamCardProps) {
  const addOfferBoxRef = useRef<HTMLDivElement>(null);
  const isLandings = stream.schema === "landings";
  const dirty = st ? isStreamDraftDirty(st.draft, st.baseline) : false;

  useEffect(() => {
    if (!st?.addDropdownOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        addOfferBoxRef.current &&
        !addOfferBoxRef.current.contains(event.target as Node)
      ) {
        onAddDropdownClose(stream.id);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [st?.addDropdownOpen, stream.id, onAddDropdownClose]);

  // SHOW ALL скрывает только уже удалённые в baseline (в т.ч. «removed in KT»).
  // Только что снятые REMOVE в черновике всегда видны — иначе пропадает BRING BACK.
  const baselineRemovedIds = new Set(
    st ? st.baseline.filter((o) => o.removed).map((o) => o.offer_id) : [],
  );
  const visibleOffers = st
    ? st.draft.filter(
        (o) =>
          showAllOffers || !o.removed || !baselineRemovedIds.has(o.offer_id),
      )
    : [];
  const activeSum = st
    ? st.draft.filter((o) => !o.removed).reduce((acc, o) => acc + o.share, 0)
    : 0;

  const activeOfferIds = new Set(
    st ? st.draft.filter((o) => !o.removed).map((o) => o.offer_id) : [],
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
              {entityStateLabel(stream.state)}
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
              reorderBusy || streamIdx === 0 || streamActionBusyId === stream.id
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
          {isLandings && st && (dirty || st.pushing) && (
            <>
              <button
                type="button"
                className="btn btn-primary"
                disabled={
                  Boolean(st.validationError) || st.pushing || activeSum !== 100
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
            <FlashAlert
              variant={dirty ? "warning" : "success"}
              message={st.rollbackNotice}
              onDismiss={() => onDismissFlash(stream.id, "rollbackNotice")}
            />
          )}
          {st.validationError && (
            <FlashAlert
              variant="danger"
              message={st.validationError}
              dismissKey={st.validationError}
              onDismiss={() => onDismissFlash(stream.id, "validationError")}
            />
          )}
          {st.pushError && (
            <FlashAlert
              variant="danger"
              message={
                <>
                  <strong>Ошибка PUSH TO KT:</strong> {st.pushError}. Черновик
                  сохранён.
                </>
              }
              dismissKey={st.pushError}
              onDismiss={() => onDismissFlash(stream.id, "pushError")}
            />
          )}
          {st.pushSuccess && (
            <FlashAlert
              variant="success"
              message={st.pushSuccess}
              onDismiss={() => onDismissFlash(stream.id, "pushSuccess")}
            />
          )}

          <StreamOfferTable
            visibleOffers={visibleOffers}
            activeSum={activeSum}
            streamId={stream.id}
            pushing={st.pushing}
            onShareChange={onShareChange}
            onTogglePin={onTogglePin}
            onBringBackOffer={onBringBackOffer}
            onRemoveOffer={onRemoveOffer}
          />

          <div className="add-offer-row">
            <div className="autocomplete" ref={addOfferBoxRef}>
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
                onBlur={(e) => {
                  if (
                    !addOfferBoxRef.current?.contains(
                      e.relatedTarget as Node | null,
                    )
                  ) {
                    onAddDropdownClose(stream.id);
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
            <SearchableSelect
              className="inline-input"
              aria-label="Применить пресет сплита"
              value=""
              disabled={st.pushing || splitPresets.length === 0}
              onValueChange={(value) => {
                if (value) {
                  onApplySplitPreset(stream.id, value);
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
            </SearchableSelect>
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

import { useCallback, useEffect, useRef, useState } from "react";
import { useConfirmDialog } from "../hooks/useConfirmDialog";
import type {
  CampaignStreamsResponse,
  MetaResponse,
  PendingRollback,
} from "../types";
import { CampaignMetaForm } from "./editor/CampaignMetaForm";
import { NewStreamForm } from "./editor/NewStreamForm";
import { StreamCard } from "./editor/StreamCard";
import { useCampaignWorkspace } from "./editor/useCampaignWorkspace";
import { useStreamDrafts } from "./editor/useStreamDrafts";
import { FlashAlert } from "./FlashAlert";

interface CampaignEditorProps {
  meta: MetaResponse | null;
  initialCampaignId: number | null;
  pendingRollback?: PendingRollback | null;
  onClearPendingRollback?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

/** Редактор существующей кампании: потоки, аудит здоровья, доли и PUSH TO KT. */
export function CampaignEditor({
  meta,
  initialCampaignId,
  pendingRollback = null,
  onClearPendingRollback,
  onDirtyChange,
}: CampaignEditorProps) {
  const { confirm, prompt, dialog: confirmDialog } = useConfirmDialog();

  // Стабильный колбэк через ref: иначе fetchStreamsFromKt меняется каждый
  // рендер и useEffect в workspace уходит в бесконечный FETCH.
  const initStreamsRef = useRef<
    (data: CampaignStreamsResponse, preserveDrafts?: boolean) => void
  >(() => undefined);
  const initStreamStatesFromData = useCallback(
    (data: CampaignStreamsResponse, preserveDrafts?: boolean) => {
      initStreamsRef.current(data, preserveDrafts);
    },
    [],
  );

  const revisionRef = useRef<
    (revision?: string | null, previousRevision?: string | null) => void
  >(() => undefined);
  const onWrittenRevision = useCallback(
    (revision?: string | null, previousRevision?: string | null) =>
      revisionRef.current(revision, previousRevision),
    [],
  );

  const workspace = useCampaignWorkspace({
    meta,
    initialCampaignId,
    initStreamStatesFromData,
    onWrittenRevision,
    confirm,
  });

  const drafts = useStreamDrafts({
    selectedCampaignId: workspace.selectedCampaignId,
    streamsData: workspace.streamsData,
    meta,
    pendingRollback,
    onClearPendingRollback,
    onDirtyChange,
    fetchStreamsFromKt: workspace.fetchStreamsFromKt,
    setCampaignActionError: workspace.setCampaignActionError,
    setCampaignActionSuccess: workspace.setCampaignActionSuccess,
    prompt,
  });

  initStreamsRef.current = drafts.initStreamStatesFromData;
  revisionRef.current = drafts.acceptWrittenRevision;

  const {
    streamsData,
    campaignsLoading,
    campaignFilter,
    setCampaignFilter,
    selectedCampaignId,
    filteredCampaigns,
    campaignsHealth,
    showAllOffers,
    setShowAllOffers,
    streamsLoading,
    streamsError,
    campaignBusy,
    campaignActionError,
    setCampaignActionError,
    campaignActionSuccess,
    setCampaignActionSuccess,
    editCampaignOpen,
    setEditCampaignOpen,
    editCmpName,
    setEditCmpName,
    editCmpDomainId,
    setEditCmpDomainId,
    editCmpGroupId,
    setEditCmpGroupId,
    editCmpSourceId,
    setEditCmpSourceId,
    addStreamOpen,
    setAddStreamOpen,
    newStreamType,
    setNewStreamType,
    newStreamName,
    setNewStreamName,
    newStreamGeos,
    setNewStreamGeos,
    newStreamRedirectUrl,
    setNewStreamRedirectUrl,
    newStreamOfferId,
    setNewStreamOfferId,
    newStreamBusy,
    editingStreamId,
    setEditingStreamId,
    editStreamName,
    setEditStreamName,
    editStreamGeos,
    setEditStreamGeos,
    editStreamRedirectUrl,
    setEditStreamRedirectUrl,
    streamActionBusyId,
    reorderBusy,
    activeHealth,
  } = workspace;

  const { streamStates, anyPushing, anyDirty, splitPresets, splitPresetBusy } =
    drafts;

  const [healthNoticeHidden, setHealthNoticeHidden] = useState(false);
  const healthNoticeKey = activeHealth
    ? `${selectedCampaignId}:${activeHealth.status}:${activeHealth.issues
        .map((i) => i.code)
        .join(",")}`
    : null;

  useEffect(() => {
    setHealthNoticeHidden(false);
  }, [healthNoticeKey]);

  const removedOffersCount = Object.values(streamStates).reduce(
    (acc, st) => acc + st.draft.filter((o) => o.removed).length,
    0,
  );

  return (
    <div className="stack">
      {confirmDialog}
      <section className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">Редактор</p>
            <h1 className="page-title">Потоки и офферы</h1>
            <p className="muted-copy">
              Изменяйте состав и доли офферов в черновике с мгновенным
              пересчётом до 100% и отправляйте изменения через{" "}
              <code>PUSH TO KT</code>.
            </p>
          </div>
          <div className="btn-row">
            {streamsData?.campaign && (
              <>
                <span
                  className={`status-badge ${
                    streamsData.campaign.state === "disabled"
                      ? "status-warning"
                      : "status-success"
                  }`}
                >
                  {streamsData.campaign.state === "disabled"
                    ? "Paused"
                    : "Active"}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={campaignBusy || anyPushing}
                  onClick={() => void workspace.handleToggleCampaignState()}
                >
                  {streamsData.campaign.state === "disabled"
                    ? "Включить"
                    : "На паузу"}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={campaignBusy}
                  onClick={() => setEditCampaignOpen((v) => !v)}
                >
                  {editCampaignOpen ? "Скрыть параметры" : "Параметры"}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setAddStreamOpen((v) => !v)}
                >
                  + Поток
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={campaignBusy || anyPushing}
                  onClick={() => void workspace.handleDeleteCampaign()}
                >
                  Удалить кампанию
                </button>
              </>
            )}
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!selectedCampaignId || streamsLoading || anyPushing}
              onClick={() => void workspace.confirmFetchStreams(anyDirty)}
            >
              {streamsLoading ? "Загрузка…" : "FETCH STREAMS FROM KT"}
            </button>
            {streamsData?.campaign.keitaro_url && (
              <a
                className="btn btn-secondary"
                href={streamsData.campaign.keitaro_url}
                target="_blank"
                rel="noreferrer"
              >
                VIEW IN KT ↗
              </a>
            )}
          </div>
        </div>

        <div className="editor-toolbar">
          <div className="field">
            <label htmlFor="cmp-search">Поиск кампании (ID, имя, алиас)</label>
            <input
              id="cmp-search"
              type="text"
              placeholder="Фильтр списка кампаний…"
              value={campaignFilter}
              onChange={(e) => setCampaignFilter(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="cmp-select">Кампания</label>
            <select
              id="cmp-select"
              disabled={
                campaignsLoading || filteredCampaigns.length === 0 || anyPushing
              }
              value={selectedCampaignId ?? ""}
              onChange={(e) => {
                const nextId = e.target.value ? Number(e.target.value) : null;
                void workspace.confirmSelectCampaign(
                  nextId,
                  anyDirty,
                  anyPushing,
                );
              }}
            >
              {filteredCampaigns.length === 0 && (
                <option value="">
                  {campaignsLoading
                    ? "Загрузка кампаний…"
                    : "Кампании не найдены"}
                </option>
              )}
              {filteredCampaigns.map((c) => {
                const h = campaignsHealth[String(c.id)];
                const statePrefix = c.state === "disabled" ? "[PAUSED] " : "";
                const prefix =
                  h?.status === "error"
                    ? "[!] "
                    : h?.status === "warning"
                      ? "[~] "
                      : "";
                return (
                  <option key={c.id} value={c.id}>
                    {statePrefix}
                    {prefix}#{c.id} · {c.name} {c.alias ? `(${c.alias})` : ""}
                  </option>
                );
              })}
            </select>
          </div>

          <div className="toolbar-toggle">
            <label
              className="checkbox-pill"
              title="Показывать удалённые офферы (removed) в таблицах потоков"
            >
              <input
                type="checkbox"
                checked={showAllOffers}
                onChange={(e) => setShowAllOffers(e.target.checked)}
                aria-describedby="show-all-offers-hint"
              />
              <span>
                SHOW ALL OFFERS
                {removedOffersCount > 0 && (
                  <span className="muted-count"> ({removedOffersCount})</span>
                )}
              </span>
            </label>
            <span id="show-all-offers-hint" className="sr-only">
              {removedOffersCount > 0
                ? showAllOffers
                  ? `Показаны все офферы, включая ${removedOffersCount} удалённых`
                  : `Скрыто удалённых офферов: ${removedOffersCount}`
                : "Удалённых офферов пока нет — после REMOVE они появятся здесь"}
            </span>
            {activeHealth && (
              <span
                className={`status-badge ${
                  activeHealth.status === "ok"
                    ? "status-success"
                    : activeHealth.status === "warning"
                      ? "status-warning"
                      : "status-danger"
                }`}
              >
                Health:{" "}
                {activeHealth.status === "ok"
                  ? "OK"
                  : `${activeHealth.issues.length} пробл.`}
              </span>
            )}
          </div>
        </div>

        {activeHealth &&
          activeHealth.issues.length > 0 &&
          !healthNoticeHidden && (
            <FlashAlert
              variant={activeHealth.status === "error" ? "danger" : "warning"}
              autoHideMs={0}
              dismissKey={healthNoticeKey ?? undefined}
              message={
                <>
                  <strong>Pre-flight / Health Audit:</strong>
                  <ul className="diff-list">
                    {activeHealth.issues.map((issue, idx) => (
                      <li key={`${issue.code}-${idx}`} className="diff-item">
                        <span>{issue.message}</span>
                      </li>
                    ))}
                  </ul>
                </>
              }
              onDismiss={() => setHealthNoticeHidden(true)}
              style={{ marginTop: "0.875rem" }}
            />
          )}

        {streamsError && (
          <FlashAlert
            variant="danger"
            message={streamsError}
            onDismiss={() => workspace.setStreamsError(null)}
            style={{ marginTop: "0.875rem" }}
          />
        )}

        {campaignActionError && (
          <FlashAlert
            variant="danger"
            message={campaignActionError}
            onDismiss={() => setCampaignActionError(null)}
            style={{ marginTop: "0.875rem" }}
          />
        )}

        {campaignActionSuccess && (
          <FlashAlert
            variant="success"
            message={campaignActionSuccess}
            onDismiss={() => setCampaignActionSuccess(null)}
            style={{ marginTop: "0.875rem" }}
          />
        )}

        {editCampaignOpen && streamsData?.campaign && (
          <CampaignMetaForm
            meta={meta}
            name={editCmpName}
            domainId={editCmpDomainId}
            groupId={editCmpGroupId}
            sourceId={editCmpSourceId}
            busy={campaignBusy}
            onNameChange={setEditCmpName}
            onDomainIdChange={setEditCmpDomainId}
            onGroupIdChange={setEditCmpGroupId}
            onSourceIdChange={setEditCmpSourceId}
            onSave={() => void workspace.handleSaveCampaignMeta()}
            onCancel={() => setEditCampaignOpen(false)}
          />
        )}

        {addStreamOpen && streamsData?.campaign && (
          <NewStreamForm
            meta={meta}
            streamType={newStreamType}
            name={newStreamName}
            geos={newStreamGeos}
            redirectUrl={newStreamRedirectUrl}
            offerId={newStreamOfferId}
            busy={newStreamBusy}
            onTypeChange={(val) => {
              setNewStreamType(val);
              setNewStreamName(
                val === "geo_redirect" ? "Geo DE" : "Доп. офферы",
              );
            }}
            onNameChange={setNewStreamName}
            onGeosChange={setNewStreamGeos}
            onRedirectUrlChange={setNewStreamRedirectUrl}
            onOfferIdChange={setNewStreamOfferId}
            onCreate={() => void workspace.handleCreateStream()}
            onCancel={() => setAddStreamOpen(false)}
          />
        )}
      </section>

      {streamsData && streamsData.streams.length === 0 && !streamsLoading && (
        <section className="card">
          <p className="muted-copy">У выбранной кампании пока нет потоков.</p>
        </section>
      )}

      {streamsData?.streams.map((stream, streamIdx) => (
        <StreamCard
          key={stream.id}
          stream={stream}
          streamIdx={streamIdx}
          totalStreams={streamsData.streams.length}
          streamState={streamStates[stream.id]}
          meta={meta}
          showAllOffers={showAllOffers}
          reorderBusy={reorderBusy}
          streamActionBusyId={streamActionBusyId}
          editingStreamId={editingStreamId}
          editStreamName={editStreamName}
          editStreamGeos={editStreamGeos}
          editStreamRedirectUrl={editStreamRedirectUrl}
          splitPresets={splitPresets}
          splitPresetBusy={splitPresetBusy}
          onMoveStream={(idx, delta) =>
            void workspace.handleMoveStream(idx, delta)
          }
          onToggleStreamState={(s) => void workspace.handleToggleStreamState(s)}
          onOpenStreamEdit={workspace.openStreamEdit}
          onCancelStreamEdit={() => setEditingStreamId(null)}
          onEditStreamNameChange={setEditStreamName}
          onEditStreamGeosChange={setEditStreamGeos}
          onEditStreamRedirectUrlChange={setEditStreamRedirectUrl}
          onSaveStreamEdit={(s) => void workspace.handleSaveStreamEdit(s)}
          onDeleteStream={(s) => void workspace.handleDeleteStream(s)}
          onPushToKt={(sid) => void drafts.handlePushToKt(sid)}
          onCancelDraft={drafts.handleCancelDraft}
          onShareChange={drafts.handleShareChange}
          onTogglePin={drafts.handleTogglePin}
          onBringBackOffer={drafts.handleBringBackOffer}
          onRemoveOffer={drafts.handleRemoveOffer}
          onAddQueryFocus={drafts.setAddQueryFocus}
          onAddQueryChange={drafts.setAddQueryChange}
          onSelectOfferToAdd={drafts.setSelectOfferToAdd}
          onAddOffer={drafts.handleAddOffer}
          onApplySplitPreset={drafts.handleApplySplitPreset}
          onSaveSplitPreset={(s) => void drafts.handleSaveSplitPreset(s)}
          onDismissFlash={drafts.dismissStreamFlash}
        />
      ))}
    </div>
  );
}

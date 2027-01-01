import { furnitureName } from "../library/furnitureName.js";
import { useTranslation } from "react-i18next";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Info, X } from "lucide-react";
import RotationControl from "./RotationControl.jsx";
import DiyPreview from "../diy/DiyPreview.jsx";
import { createPreviewQueue } from "./previewQueue.js";
import { selectionFromHit, liveObjects } from "./liveModel.js";
import { displayApiError, localError, responseError } from "../apiErrors.js";
import SceneSyncStatus from "./SceneSyncStatus.jsx";
import { preparePreviewDocument } from "./previewDocument.js";
import { previewKey, previewFeedback } from "./previewIdentity.js";
import { canSyncLiveScene, mayReuseSavedScene } from "./liveSceneUpdates.js";
import { isWallAirConditioner } from "../viewer/cutaway.js";
import CutawayHint from "../components/CutawayHint.jsx";

export default function LivePreview({
  whiteModel,
  showOverheadLights,
  movementFeedback,
  document,
  committedDocument,
  jobId,
  selected,
  selectionType = null,
  canSelect,
  active = true,
  busy,
  editError,
  onDismissEditError,
  onSelect,
  onGesture,
  onRotate,
  onRotationPreview,
  onRotationFinish,
  onRotationCancel,
  placement,
  onPlacementMove,
  onPlacementConfirm,
  focusRequest,
  savedModelUrl,
  savedDocument,
}) {
  const { t } = useTranslation();
  const [cutaway, setCutaway] = useState(true);
  const renderingNoteId = useId();
  const [showRenderingNote, setShowRenderingNote] = useState(false);
  const dismissRenderingNote = () => {
    setShowRenderingNote(false);
  };
  const [rotationOpen, setRotationOpen] = useState(false);
  useEffect(
    () => setRotationOpen(false),
    [selected?.type, selected?.index, jobId],
  );
  const [hasVisibleModel, setHasVisibleModel] = useState(false);
  const [readyVersion, setReadyVersion] = useState(0);
  const [model, setModel] = useState(null),
    [state, setState] = useState({ phase: "pending" }),
    [retry, setRetry] = useState(0);
  const queue = useRef(null),
    currentUrl = useRef(null),
    revision = useRef(0),
    latest = useRef(null);
  const readyModel = useRef(null),
    currentModel = useRef(null),
    desiredKey = useRef(null);
  currentModel.current = model;
  latest.current = { document, onSelect, onGesture };
  const input = committedDocument || document;
  const preview = useMemo(() => preparePreviewDocument(input), [input]);
  const livePreview = useMemo(
    () => (document === input ? preview : preparePreviewDocument(document)),
    [document, input, preview],
  );
  const key = useMemo(() => previewKey(preview.document), [preview.document]);
  const savedKey = useMemo(
    () => (savedDocument ? previewKey(savedDocument) : null),
    [savedDocument],
  );
  desiredKey.current = key;
  // 初次构建时先展示该项目最后保存的真实 GLB，不使用几何占位模型。
  useEffect(() => {
    if (active && savedModelUrl && savedDocument)
      setModel(
        (current) =>
          current || {
            url: savedModelUrl,
            document: savedDocument,
            fallback: true,
            key: savedKey,
            revision: 0,
          },
      );
  }, [active, savedModelUrl, savedDocument, savedKey]);
  const signature = useMemo(() => JSON.stringify(input), [input]);
  useEffect(() => {
    if (!active) return;
    queue.current = createPreviewQueue({
      initialRevision: revision.current,
      report: (value) => {
        revision.current = value.revision;
        setState(value);
      },
      build: async (snapshot, signal, report) => {
        const displaySnapshot = preparePreviewDocument(snapshot).document;
        const timeout = AbortSignal.timeout(210000);
        let response;
        try {
          response = await guardedFetch(`/api/jobs/${jobId}/preview`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              ...displaySnapshot,
              name: t("live.live3DDesign"),
            }),
            signal: AbortSignal.any([signal, timeout]),
          });
          if (!response.ok) {
            const value = await response.json().catch(() => ({}));
            throw responseError(value, response.status);
          }
          report({ phase: "downloading" });
          return await response.blob();
        } catch (error) {
          if (timeout.aborted && !signal.aborted)
            throw localError("live.modelUpdateTimedOutRetrySync");
          throw error;
        }
      },
      publish: ({ result, document: snapshot, revision: value }) => {
        const url = URL.createObjectURL(result);
        if (currentUrl.current) URL.revokeObjectURL(currentUrl.current);
        currentUrl.current = url;
        setModel({
          url,
          document: preparePreviewDocument(snapshot).document,
          key: previewKey(preparePreviewDocument(snapshot).document),
          revision: value,
        });
        setState({ phase: "loading", revision: value });
      },
    });
    return () => {
      queue.current?.close();
      queue.current = null;
    };
  }, [jobId, active]);
  useEffect(() => {
    if (!active) return;
    const rendered = readyModel.current;
    // 返回三维页或刷新时先载入已有模型，确认本地绑定能力后再决定是否建模。
    if (
      !rendered &&
      retry === 0 &&
      savedModelUrl &&
      mayReuseSavedScene(savedDocument, preview.document)
    ) {
      queue.current?.cancel();
      setState({ phase: "loading", revision: revision.current });
      return;
    }
    if (
      rendered &&
      currentModel.current?.url === rendered.url &&
      canSyncLiveScene(
        currentModel.current.document,
        preview.document,
        rendered.capabilities,
      )
    ) {
      queue.current?.cancel();
      setModel((current) =>
        current?.fallback ? { ...current, fallback: false } : current,
      );
      setState({ phase: "ready", revision: revision.current });
      return;
    }
    // 同一份已显示的模型不重复生成；切回页面、锁定对象也不应重新读条。
    if (rendered?.key === key && currentModel.current?.url === rendered.url) {
      queue.current?.cancel();
      setModel((current) =>
        current?.fallback ? { ...current, fallback: false } : current,
      );
      setState({ phase: "ready", revision: revision.current });
      return;
    }
    if (savedModelUrl && savedKey === key && retry === 0) {
      queue.current?.cancel();
      setModel({
        url: savedModelUrl,
        document: savedDocument,
        key,
        fallback: false,
        revision: revision.current,
      });
      setState({ phase: "loading", revision: revision.current });
      return;
    }
    queue.current?.submit(JSON.parse(signature));
  }, [key, jobId, active, retry, savedKey, savedModelUrl, readyVersion]);
  useEffect(
    () => () => {
      if (currentUrl.current) URL.revokeObjectURL(currentUrl.current);
    },
    [],
  );
  const item = selected && liveObjects(document, selected.type)[selected.index];
  const itemLabel =
    (selected?.type === "furniture" ? furnitureName(item) : item?.name) ||
    (selected
      ? `${{ furniture: t("versions.furniture"), walls: t("live.wall"), rooms: t("live.floorSpace"), lights: t("live.light"), openings: item?.kind === "window" ? t("live.window") : item?.kind === "door" ? t("live.door") : t("live.passage") }[selected.type]} ${selected.index + 1}`
      : t("live.clickTheModelToSelectAn"));
  const dragging = document !== input;
  const feedback = previewFeedback(
    state.phase,
    hasVisibleModel,
    model?.fallback,
  );
  const statusLabel =
    state.phase === "error"
      ? t("live.modelUpdateFailed", {
          reason: displayApiError(state.cause ?? state.message, t),
          action: hasVisibleModel
            ? t("live.currentModelRetainedKeepEditingOr")
            : t("live.retryLoadingYourDraftIsSaved"),
        })
      : dragging
        ? t("live.editingIn3DReleaseTo")
        : state.phase === "ready"
          ? t("live.value3DSyncedSelectAndDrag")
          : !hasVisibleModel
            ? t("live.loading3DModel")
            : t("live.syncingInBackgroundKeepEditing");
  return (
    <section
      className="scene-editor-canvas"
      aria-label={t("live.value3DDesignCanvas")}
      data-content-ready={hasVisibleModel}
    >
      <div className="scene-topbar">
        <div className="live-preview-heading">
          <strong>{placement ? t("live.chooseDestination") : itemLabel}</strong>
          <span className="scene-sync" title={statusLabel} role="status">
            {dragging && state.phase !== "error"
              ? t("live.adjusting")
              : feedback.label}
          </span>
        </div>
        <div className="live-preview-light">
          <button
            type="button"
            aria-expanded={showRenderingNote}
            aria-controls={renderingNoteId}
            onClick={() =>
              showRenderingNote
                ? dismissRenderingNote()
                : setShowRenderingNote(true)
            }
          >
            {t("live.previewQuality")}
          </button>
          {!placement &&
            selected?.type === "furniture" &&
            item &&
            !item.edit_hidden && (
              <button
                aria-expanded={rotationOpen}
                onClick={() => setRotationOpen(!rotationOpen)}
              >
                {rotationOpen
                  ? t("live.hideRotation")
                  : t("live.rotateFurniture")}
              </button>
            )}
          <button aria-pressed={cutaway} onClick={() => setCutaway(!cutaway)}>
            {cutaway ? t("live.cutawayWalls") : t("live.fullWalls")}
          </button>
          {cutaway && (
            <CutawayHint
              editing
              revealed={
                selected?.type === "furniture" &&
                !!item &&
                !item.edit_hidden &&
                isWallAirConditioner(item)
              }
            />
          )}
        </div>
      </div>
      {showRenderingNote && (
        <div className="scene-rendering-note" id={renderingNoteId} role="note">
          <Info size={15} aria-hidden="true" />
          <p>
            {whiteModel ? (
              <>
                {t("live.theWhiteModelUsesSimplifiedFurniture")}
                <span>{t("live.onceTheLayoutIsReadyChoose")}</span>
              </>
            ) : (
              <>
                {t("live.simplifiedLightingKeepsDraggingAndRotation")}
                <span>{t("live.generateTheLatest3DVersion")}</span>
              </>
            )}
          </p>
          <button
            type="button"
            aria-label={t("live.closeQualityNotes")}
            onClick={dismissRenderingNote}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      )}
      {(editError || state.phase === "error") && (
        <div className="scene-error" role="alert">
          <span>
            {editError
              ? t("live.changeNotApplied", { reason: editError })
              : statusLabel}
          </span>
          {state.phase === "error" && (
            <button onClick={() => setRetry((n) => n + 1)}>
              {t("renders.syncAgain")}
            </button>
          )}
          {editError && (
            <button
              type="button"
              className="scene-error-close"
              aria-label={t("live.dismissEditNotice")}
              title={t("live.dismiss")}
              onClick={onDismissEditError}
            >
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
      <div className="scene-progress-anchor">
        <SceneSyncStatus
          state={state}
          hidden={!active || dragging}
          hasContent={hasVisibleModel}
          fallback={model?.fallback}
        />
      </div>
      {movementFeedback && (
        <div
          className="placement-advice"
          data-warning={movementFeedback.warning}
        >
          {movementFeedback.text}
          <small>{t("live.placementGuidePositionStaysUnderYour")}</small>
        </div>
      )}
      {rotationOpen &&
        !placement &&
        selected?.type === "furniture" &&
        item &&
        !item.edit_hidden && (
          <div className="scene-rotation-tools">
            <RotationControl
              key={item.edit_id || selected.index}
              compact
              scene
              value={item.rotation}
              disabled={
                busy || item.edit_locked || !hasVisibleModel || model?.fallback
              }
              onChange={onRotate}
              onPreview={onRotationPreview}
              onFinish={onRotationFinish}
              onCancel={onRotationCancel}
            />
          </div>
        )}
      {model ? (
        <DiyPreview
          whiteModel={whiteModel}
          frontDirection={1}
          movementFeedback={movementFeedback}
          managedLoading
          night={false}
          showOverheadLights={showOverheadLights}
          cutaway={cutaway}
          modelUrl={model.url}
          modelDocument={model.document}
          liveDocument={model.fallback ? model.document : livePreview.document}
          sceneStatus={state}
          pendingDocument={livePreview.document}
          liveSelection={selected}
          focusRequest={model.fallback ? null : focusRequest}
          selectionType={selectionType}
          canSelect={canSelect}
          liveEditable={
            !model.fallback && !busy && active && hasVisibleModel && !placement
          }
          placement={
            !model.fallback && active && !busy && hasVisibleModel
              ? placement
              : null
          }
          onPlacementMove={onPlacementMove}
          onPlacementConfirm={onPlacementConfirm}
          onSceneGesture={onGesture}
          onModelReady={(url, capabilities) => {
            const loaded = currentModel.current;
            if (url !== loaded?.url) return;
            setHasVisibleModel(true);
            readyModel.current = { url, key: loaded.key, capabilities };
            setReadyVersion((value) => value + 1);
            if (loaded.key === desiredKey.current) {
              setState({ phase: "ready", revision: revision.current });
              if (loaded.fallback)
                setModel((current) => ({ ...current, fallback: false }));
            }
          }}
          onModelError={(message, url) => {
            if (url === currentModel.current?.url)
              setState({ phase: "error", revision: model.revision, message });
          }}
          onObjectSelect={(data, visibleSnapshot) => {
            if (!data) return latest.current.onSelect(null);
            const selection = selectionFromHit(
              data,
              visibleSnapshot || model.document,
              latest.current.document,
            );
            if (selection) latest.current.onSelect(selection);
          }}
        />
      ) : (
        <div className="live-preview-wait">
          {state.phase === "error" ? (
            t("live.modelLoadingFailedSyncAgain")
          ) : (
            <span>
              {whiteModel
                ? t("live.preparingWhiteModel")
                : t("live.preparing3DSpace")}
            </span>
          )}
        </div>
      )}
    </section>
  );
}
import { guardedFetch } from "../connectionGuard.js";

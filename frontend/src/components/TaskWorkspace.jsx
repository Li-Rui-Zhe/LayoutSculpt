import { displayApiError, generationError } from "../apiErrors.js";
import { useTranslation } from "react-i18next";
import { deliveryNotice, jobStageLabel } from "../jobStages.js";
import { ReferencePlan } from "./InlineComparison.jsx";
import ImageCompare from "./ImageCompare.jsx";
import OperationStatus from "./OperationStatus.jsx";
import InitialPreviewStatus from "./InitialPreviewStatus.jsx";
import ProgressBoundary from "./ProgressBoundary.jsx";
import { lazy, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Box,
  CircleCheck,
  LoaderCircle,
  Image,
  ListChecks,
  FolderDown,
  Download,
  SlidersHorizontal,
  ArrowRight,
  PencilRuler,
  TriangleAlert,
  X,
} from "lucide-react";
import Deliverables from "./Deliverables.jsx";
import CaptureDialog from "./CaptureDialog.jsx";
import ShareExport from "./ShareExport.jsx";
import Viewport from "./Viewport.jsx";
import RoomTourOverlay from "./RoomTourOverlay.jsx";
import Modal from "./Modal.jsx";
import { useWorkspaceNavigation } from "./useWorkspaceNavigation.js";
import { useStudio } from "../hooks/useStudio.js";
import { showcase } from "../catalog.js";
import { terminal } from "../api.js";
import { usesWhiteModel } from "../projects.js";
import { StatusBadge } from "./TaskRail.jsx";
import WorkspaceSidebar from "./WorkspaceSidebar.jsx";
import StructureReview from "./StructureReview.jsx";
import SourceOverlay from "./SourceOverlay.jsx";
import RetryDialog from "./RetryDialog.jsx";
import { useUrlContext } from "../hooks/urlContext.js";
import { materialSelection } from "../materials/assignments.js";
import { Activity } from "./TaskActivity.jsx";
import { CanvasActions } from "./CanvasActions.jsx";
import { RoomViewTools } from "./RoomViewTools.jsx";
import {
  RoomPanel,
  OverviewPanel,
  AppearancePanel,
  TaskPanel,
  TaskRecovery,
} from "./WorkspacePanels.jsx";

const ManualEditor = lazy(() => import("../editor/ManualEditor.jsx"));

const defaultSettings = {
  shadows: true,
  rotate: false,
  grid: false,
  cutaway: true,
};

// 外观、撤销和导出按任务隔离，渲染器由应用复用。
export default function TaskWorkspace({
  job,
  projects,
  onCreate,
  onConnections,
  active = true,
  headingHost,
  reviewEditorRequest,
  onReturnToRoamReview,
  onReturnFromLayout,
  placementRequest,
  onPlacementConsumed,
  boundaryRequest,
  onBoundaryConsumed,
  onArchitectureContext,
  materialRequest,
  onMaterialConsumed,
  onMaterialContext,
  onInteriorView,
  interiorViewRequest,
  onInteriorViewRequestConsumed,
  imported,
  onImportModel,
  onClearImport,
  diyMode = null,
  onExitDiy,
  onDiyModeChange,
}) {
  const { t, i18n } = useTranslation();
  const id = job?.id || "sample";
  const parentId = job?.parent_id;
  const studio = useStudio(id);
  const { state, update, undo, redo, storageError } = studio;
  const [rooms, setRooms] = useState([]);
  const [roomView, setRoomView] = useUrlContext("room", "", active);
  const [roomIsolated, setRoomIsolated] = useState(false);
  const [comparePlan, setComparePlan] = useState(false);
  const [showOverlay, setShowOverlay] = useState(false);
  const [tour, setTour] = useState(null);
  const [savedCamera, setSavedCamera] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(`camera:${id}`));
    } catch {
      return null;
    }
  });
  const [floorRequest, setFloorRequest] = useState(null);
  useEffect(() => {
    onMaterialContext?.({ id, rooms });
  }, [id, rooms, onMaterialContext]);
  const lastMaterialRequest = useRef(null);
  const hasModel = !job || job.status === "succeeded";
  const reviewing = job?.status === "awaiting_review";
  const host = useRef(null);
  const {
    tab, setTab, panel, setPanel, mobile,
    inspectorOpen, setInspectorOpen, inspectorVisible,
  } = useWorkspaceNavigation({ id, job, active, host, tour, hasModel, reviewing });
  const editRequest =
    job?.status === "succeeded"
      ? placementRequest || boundaryRequest || diyMode
      : reviewing && (boundaryRequest || (active && reviewEditorRequest));
  const editingRoamLayout = !!onReturnFromLayout;
  useEffect(() => {
    if (editRequest || editingRoamLayout) setTab("edit");
  }, [editRequest, editingRoamLayout, setTab]);
  useEffect(() => {
    if (!materialRequest || lastMaterialRequest.current === materialRequest.id)
      return;
    if (materialRequest.edit) {
      setTab("edit");
      return;
    }
    lastMaterialRequest.current = materialRequest.id;
    update((s) =>
      materialSelection(
        s,
        materialRequest.materialId,
        materialRequest.category,
        materialRequest.roomId,
      ),
    );
    setPanel("design");
    setTab("design");
    setInspectorOpen(true);
    onMaterialConsumed?.();
  }, [materialRequest, update, onMaterialConsumed]);
  const [loading, setLoading] = useState(true);
  const sawGeneration = useRef(false);
  const [completedUrl, setCompletedUrl] = useState(null);
  const generating = ["queued", "running"].includes(job?.status);
  useEffect(() => {
    if (generating) sawGeneration.current = true;
  }, [generating]);
  useEffect(() => {
    if (!completedUrl) return;
    const timer = setTimeout(() => setCompletedUrl(null), 5000);
    return () => clearTimeout(timer);
  }, [completedUrl]);
  const [spaceVisible, setSpaceVisible] = useState(false);
  const [modelError, setModelError] = useState("");
  useEffect(() => {
    if (!loading && roomView && rooms.some((r) => r.id === roomView))
      viewer.current?.focusRoom(roomView, false);
  }, [loading, rooms]);
  const [zoom, setZoom] = useState(100);
  const [thumbs, setThumbs] = useState({});
  const [view, setView] = useState("perspective");
  const [busy, setBusy] = useState(false);
  const [actionFailure, setActionError] = useState("");
  const actionError = displayApiError(actionFailure, t);
  useEffect(() => {
    if (!imported) return;
    setModelError("");
    setTab("design");
  }, [imported, setTab]);
  const [notice, setNotice] = useState("");
  const [improving, setImproving] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [improvement, setImprovement] = useState("restructure");
  const [captureRequested, setCaptureRequested] = useState(false);
  const [shareRequested, setShareRequested] = useState(false),
    [sharing, setSharing] = useState(false);
  useEffect(() => {
    if (shareRequested && tab === "design" && !loading && !modelError) {
      setSharing(true);
      setShareRequested(false);
    }
  }, [shareRequested, tab, loading, modelError]);
  const actionLock = useRef(false);
  useEffect(() => {
    if (!active || tab !== "design" || modelError) setCaptureRequested(false);
  }, [active, tab, modelError]);
  const viewer = useRef(null);
  useEffect(() => {
    if (!active || !interiorViewRequest) return;
    if (tab !== "design") {
      setTab("design");
      return;
    }
    const { room } = interiorViewRequest;
    if (room && !modelError && (loading || !spaceVisible)) return;
    onInteriorViewRequestConsumed();
    if (room && !modelError && viewer.current?.startTour(room)) {
      setRoomView(room);
      setRoomIsolated(false);
    } else if (!room) {
      setNotice({ localKey: "tours.adjustTheAngleAndSelectCapture" });
    }
  }, [
    active,
    interiorViewRequest,
    tab,
    loading,
    spaceVisible,
    modelError,
    onInteriorViewRequestConsumed,
    setRoomView,
    setTab,
  ]);
  const settings = useMemo(
    () => ({ ...defaultSettings, ...state.settings }),
    [state.settings],
  );
  const title =
    job?.name.replace(/\.(png|jpe?g|webp)$/i, "") ||
    imported?.name ||
    showcase.title;
  const url =
    job?.result?.model_url ||
    imported?.url ||
    `${showcase.model_url}?v=${showcase.revision || showcase.id}`;
  const currentResult = job?.result;
  const whiteModel = usesWhiteModel(job);
  const canViewOverlay =
    job?.status === "succeeded" &&
    currentResult?.source_alignment_url &&
    currentResult?.layout_url;
  const reviewIncomplete =
    canViewOverlay &&
    !currentResult.consistency?.source_reviewed &&
    ["timed_out", "incomplete"].includes(currentResult.ai_review?.status);
  const initialModel = !hasModel && currentResult?.preview?.model_url;
  const hasInitialModel = Boolean(initialModel);
  useEffect(() => {
    // 初稿首次就绪时自动展示，后续复核换版保留用户选择的页签。
    if (hasInitialModel)
      setTab((current) => (current === "activity" ? "design" : current));
  }, [hasInitialModel, setTab]);
  const reset = (top = false) => {
    viewer.current?.isolateRoom(null);
    setRoomIsolated(false);
    setRoomView("");
    setView(top ? "top" : "perspective");
    viewer.current?.reset(top);
  };
  const selectRoom = (roomId) => {
    setTab("design");
    if (!roomId) {
      reset();
      return;
    }
    if (roomIsolated) viewer.current?.isolateRoom(roomId);
    setRoomView(roomId);
    viewer.current?.focusRoom(roomId, false);
  };
  const selectMaterial = (material, category) =>
    update((s) =>
      materialSelection(
        s,
        material.id,
        category,
        rooms.some((r) => r.id === s.floorTarget) ? s.floorTarget : "all",
      ),
    );
  const action = async (verb, changes) => {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusy(true);
    setActionError("");
    try {
      await projects[verb](id, changes);
      setImproving(false);
    } catch (e) {
      setActionError(e);
    } finally {
      setBusy(false);
      actionLock.current = false;
    }
  };
  const selectInteriorView = () => {
    try {
      const image = viewer.current?.snapshot({
        maxDimension: 1920,
        type: "image/jpeg",
        interiorReference: true,
      });
      if (!image?.startsWith("data:image/jpeg;base64,"))
        throw Error(t("tours.viewNotReady"));
      const room = rooms.find((r) => r.id === (tour?.room || roomView));
      onInteriorView({
        image,
        projectId: id,
        title,
        room: tour?.room,
        roomName: room?.name,
        roomKind: room?.kind,
        framing: tour ? "walkthrough" : undefined,
        lighting: state.preset,
      });
    } catch {
      setNotice({ localKey: "tours.cannotCaptureThisViewWaitFor" });
    }
  };
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 3000);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (!active || tab === "edit") return;
    const handler = (e) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === "z" &&
        !e.defaultPrevented &&
        !document.querySelector("dialog[open], .factory-workspace[inert]") &&
        !["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName) &&
        !e.target.isContentEditable
      ) {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [undo, redo, active, tab]);
  const heading = (
    <header className="task-heading">
      <div className="project-title">
        <h1 title={job?.name || imported?.name || t("shell.showcase")}>
          {job || imported ? title : t("shell.showcase")}
        </h1>
        {imported ? (
          <span className="status-badge">
            <Box size={11} aria-hidden="true" />
            {t("workspace.local")}
          </span>
        ) : (
          <StatusBadge status={job?.status} />
        )}
      </div>
      {job?.status === "succeeded" && (
        <div className="project-actions">
          {tab !== "edit" ? (
            <button
              type="button"
              className="primary-button layout-edit-button"
              title={t("workspace.editHint")}
              onClick={() => setTab("edit")}
            >
              <PencilRuler size={16} />
              <span>{t("workspace.edit")}</span>
            </button>
          ) : (
            !editingRoamLayout && (
              <button
                className="secondary-button export-button"
                aria-label={t("workspace.export")}
                onClick={() => setTab("assets")}
              >
                <Download size={15} />
                <span>{t("workspace.export")}</span>
              </button>
            )
          )}
        </div>
      )}
    </header>
  );
  return (
    <div
      className={`task-workspace ${tab === "edit" ? "is-editing" : ""} ${reviewing ? "is-reviewing" : ""}`}
      ref={host}
      hidden={!active}
    >
      {active && headingHost
        ? createPortal(heading, headingHost)
        : !headingHost && heading}
      {storageError && (
        <p className="connection-alert" role="status">
          {storageError}
        </p>
      )}
      {job?.record_warning && (
        <p className="connection-alert" role="alert">
          {displayApiError({ code: job.record_warning_code, message: job.record_warning }, t)}
        </p>
      )}
      {tab === "edit" && job && (
        <ProgressBoundary label={t("workspace.opening")}>
          <ManualEditor
            key={editingRoamLayout ? job.id + "-roam" : job.id}
            onLayoutSaved={onReturnFromLayout}
            job={job}
            active={active}
            projects={projects}
            designMode={diyMode}
            onDesignModeChange={onDiyModeChange}
            onArchitectureContext={onArchitectureContext}
            pendingEdit={[
              {
                kind: "surface",
                request: materialRequest?.edit && materialRequest,
                done: onMaterialConsumed,
              },
              {
                kind: "floor",
                request: floorRequest,
                done: () => setFloorRequest(null),
              },
              {
                kind: "boundary",
                request: boundaryRequest,
                done: onBoundaryConsumed,
              },
              {
                kind: "placement",
                request: placementRequest,
                done: onPlacementConsumed,
              },
            ].find(({ request }) => request && (!request.jobId || request.jobId === job.id))}
            onClose={() => {
              setTab(reviewing ? "review" : hasModel ? "design" : "activity");
              if (onReturnFromLayout) onReturnFromLayout();
              else if (onReturnToRoamReview) onReturnToRoamReview();
              else if (diyMode) onExitDiy?.();
            }}
          />
        </ProgressBoundary>
      )}
      {active && reviewing && tab !== "edit" && (
        <StructureReview
          job={job}
          projects={projects}
          onEdit={() => setTab("edit")}
        />
      )}
      <div
        className={`workspace-columns ${inspectorVisible ? "has-inspector" : "preview-only"} ${tour ? "tour-workspace" : ""} ${hasModel && tab === "design" ? "model-preview-columns" : ""}`}
        hidden={tab === "edit" || reviewing}
      >
        <div className="design-column">
          {initialModel && tab === "design" && (
            <InitialPreviewStatus
              job={job}
              events={projects.events}
              connectionError={projects.error}
              busy={busy}
              error={actionError}
              onTimeline={() => setTab("activity")}
              onSource={() => setTab("source")}
              onContinue={() =>
                action("continue", { revision: job.updated_at })
              }
            />
          )}
          {hasModel && actionError && !improving && (
            <div className="form-error" role="alert">
              {actionError}
            </div>
          )}
          {tab === "design" && reviewIncomplete && (
            <div className="delivery-notice" role="status">
              <TriangleAlert size={17} />
              <p>{t("workspace.reviewWarning")}</p>
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  setShowOverlay(true);
                  setTab("source");
                }}
              >
                {t("workspace.check")} <ArrowRight size={13} />
              </button>
            </div>
          )}
          {currentResult?.delivery_notice && (
            <div className="delivery-notice" role="status">
              <TriangleAlert size={17} />
              <p>{deliveryNotice(currentResult, t, i18n.language)}</p>
              <button
                className="text-button"
                disabled={busy}
                title={t("workspace.versionHint")}
                onClick={() => action("refine")}
              >
                {t("workspace.continue")} <ArrowRight size={13} />
              </button>
            </div>
          )}
          <nav className="workspace-tabs" aria-label={t("workspace.content")}>
            {[
              ["design", Box, t("workspace.design")],
              ["source", Image, t("workspace.original")],
              ["activity", ListChecks, t("tasks.activity")],
              ["assets", FolderDown, t("workspace.assets")],
            ]
              .filter(([key]) => job || key === "design")
              .map(([key, Icon, label]) => (
                <button
                  key={key}
                  className={tab === key ? "active" : ""}
                  aria-pressed={tab === key}
                  aria-label={label}
                  onClick={() => setTab(key)}
                >
                  <Icon size={17} aria-hidden="true" />
                  {label}
                  {key === "assets" &&
                    job?.status === "succeeded" &&
                    job.result && (
                      <span>
                        {3 +
                          Number(!!job.result.blend_url) +
                          Number(!!job.result.consistency_url) +
                          Number(!!job.result.quality_url)}
                      </span>
                    )}
                </button>
              ))}
            <div className="workspace-tools" hidden={!!tour}>
              <button
                aria-label={t("workspace.panel")}
                title={
                  tab === "design"
                    ? t("workspace.settings")
                    : t("workspace.info")
                }
                aria-expanded={inspectorVisible}
                aria-controls={`inspector-${id}`}
                className={inspectorVisible ? "active" : ""}
                onClick={() => setInspectorOpen(!inspectorOpen)}
              >
                <SlidersHorizontal size={15} />
                <span className="tool-label">
                  <span>
                    {t("workspace.project")}
                    {i18n.language === "en" && " "}
                  </span>
                  {t("workspace.panelShort")}
                </span>
              </button>
            </div>
          </nav>
          <div
            className={`work-surface ${tab === "design" ? "canvas-surface" : ""} ${tour ? "tour-active" : ""}`}
          >
            <div
              className="design-panel"
              data-compare={comparePlan && !!job?.source_url && !tour}
              hidden={tab !== "design"}
            >
              <OperationStatus
                active={
                  hasModel || initialModel ? loading : !terminal(job?.status)
                }
                failed={
                  !!modelError ||
                  (!hasModel && !initialModel && job?.status === "failed")
                }
                cancelled={
                  !active ||
                  tab !== "design" ||
                  (!!initialModel && !loading) ||
                  job?.status === "cancelled" ||
                  (job?.status === "awaiting_review" &&
                    !initialModel &&
                    !hasModel)
                }
                operationKey={job?.id || url}
                className="canvas-loading"
                background={spaceVisible}
                successLabel={t("workspace.loaded")}
                label={
                  hasModel || initialModel
                    ? t("workspace.loading")
                    : t("workspace.building")
                }
                detail={
                  hasModel || initialModel
                    ? whiteModel
                      ? t("workspace.loadingWhite")
                      : t("workspace.loadingDetail")
                    : jobStageLabel(job, t)
                }
                progress={
                  job && !hasModel && !initialModel
                    ? (job.progress || 0) * 0.85
                    : undefined
                }
                estimateFrom={job && (hasModel || initialModel) ? 91 : 4}
                estimated
              />
              {initialModel && generating && !projects.error && !modelError && (
                <div className="generation-chip" role="status">
                  <LoaderCircle size={16} aria-hidden="true" />
                  {t("tasks.running")}
                  <span>{t("workspace.draft")}</span>
                </div>
              )}
              {completedUrl &&
                completedUrl === url &&
                job?.status === "succeeded" &&
                !loading &&
                !modelError && (
                  <div className="generation-chip is-complete" role="status">
                    <CircleCheck size={17} aria-hidden="true" />
                    {t("workspace.complete")}
                  </div>
                )}
              {hasModel ? (
                <>
                  <Viewport
                    ref={viewer}
                    url={url}
                    layoutUrl={currentResult?.layout_url}
                    whiteModel={whiteModel && !tour && !loading && !modelError}
                    active={active && tab === "design"}
                    state={state}
                    settings={settings}
                    onLoading={(v) => {
                      setLoading(v);
                      if (!v) setSpaceVisible(true);
                      if (
                        !v &&
                        sawGeneration.current &&
                        job?.status === "succeeded"
                      ) {
                        sawGeneration.current = false;
                        setCompletedUrl(url);
                      }
                      if (v) setRoomIsolated(false);
                    }}
                    onView={setView}
                    onError={(message) => {
                      setModelError(message);
                      if (message) setSpaceVisible(false);
                    }}
                    onZoom={setZoom}
                    showThumbnails={
                      inspectorVisible &&
                      panel === "design" &&
                      !captureRequested
                    }
                    onThumbnails={setThumbs}
                    onRooms={setRooms}
                    onTour={setTour}
                  />
                  {tour && (
                    <RoomTourOverlay
                      tour={tour}
                      viewer={viewer}
                      preset={state.preset}
                      onPreset={(preset) => update({ preset })}
                      onCaptureView={selectInteriorView}
                      onExit={() => {
                        viewer.current?.stopTour();
                        requestAnimationFrame(() =>
                          host.current?.querySelector(".tour-entry")?.focus(),
                        );
                      }}
                    />
                  )}
                  <div className="canvas-label">
                    <span className="live-dot" />
                    {view === "top" ? t("workspace.top") : t("workspace.space")}
                    <small>
                      {job
                        ? t("workspace.taskView")
                        : imported
                          ? t("workspace.localView")
                          : t("workspace.sample")}
                    </small>
                  </div>
                  <CanvasActions
                    job={job}
                    comparePlan={comparePlan}
                    setComparePlan={setComparePlan}
                    loading={loading}
                    modelError={modelError}
                    zoom={zoom}
                    view={view}
                    setNotice={setNotice}
                    setCaptureRequested={setCaptureRequested}
                    viewer={viewer}
                    host={host}
                    settings={settings}
                    reset={reset}
                    selectInteriorView={selectInteriorView}
                    studio={studio}
                  />
                  {comparePlan && job?.source_url && !tour && (
                    <ReferencePlan key={job.source_url} src={job.source_url} />
                  )}
                  <RoomViewTools
                    id={id}
                    rooms={rooms}
                    roomView={roomView}
                    setRoomIsolated={setRoomIsolated}
                    savedCamera={savedCamera}
                    setSavedCamera={setSavedCamera}
                    loading={loading}
                    modelError={modelError}
                    setNotice={setNotice}
                    viewer={viewer}
                  />
                  <div className="canvas-caption">
                    <span>{t("workspace.rotate")}</span>
                    <span>{t("workspace.pan")}</span>
                  </div>
                  {modelError && (
                    <div className="canvas-error" role="alert">
                      <h3>{t("workspace.unavailable")}</h3>
                      <p>{displayApiError(modelError, t)}</p>
                      <button
                        className="secondary-button"
                        onClick={() => {
                          setModelError("");
                          setTab(job ? "source" : "design");
                          if (!job) onClearImport();
                        }}
                      >
                        {" "}
                        {job
                          ? t("workspace.viewOriginal")
                          : t("workspace.back")}
                      </button>
                    </div>
                  )}
                </>
              ) : initialModel ? (
                <>
                  <Viewport
                    url={initialModel}
                    active={
                      active &&
                      tab === "design" &&
                      !(mobile && inspectorVisible)
                    }
                    state={state}
                    settings={settings}
                    onLoading={(v) => {
                      setLoading(v);
                      if (!v) setSpaceVisible(true);
                    }}
                    onError={(message) => {
                      setModelError(message);
                      if (message) setSpaceVisible(false);
                    }}
                  />
                  {modelError && (
                    <div className="canvas-error" role="alert">
                      <p>{displayApiError(modelError, t)}</p>
                    </div>
                  )}
                </>
              ) : (
                <div className="empty-state">
                  {terminal(job.status) ? (
                    <>
                      <TriangleAlert size={30} />
                      <h2>
                        {job.status === "failed"
                          ? t("workspace.unfinished")
                          : t("workspace.cancelled")}
                      </h2>
                      <p>{jobStageLabel(job, t)}</p>
                    </>
                  ) : (
                    <p>{jobStageLabel(job, t)}</p>
                  )}
                  <button
                    className="secondary-button"
                    onClick={() => setTab("activity")}
                  >
                    {t("workspace.viewHistory")} <ArrowRight size={14} />
                  </button>
                </div>
              )}
            </div>
            {tab === "source" && job && (
              <div className="source-page">
                <div className="section-heading">
                  <h2>{t("workspace.originalPlan")}</h2>
                  <a
                    className="text-button"
                    href={job.source_url}
                    download={t("tours.originalPlanPng", { project: title })}
                  >
                    <Download size={14} />
                    {t("workspace.saveOriginal")}
                  </a>
                </div>
                {(canViewOverlay || job.status === "succeeded") && (
                  <div className="source-toolbar">
                    {canViewOverlay && (
                      <div
                        className="review-view-tabs"
                        role="group"
                        aria-label={t("workspace.sourceMode")}
                      >
                        <button
                          type="button"
                          aria-pressed={!showOverlay}
                          onClick={() => setShowOverlay(false)}
                        >
                          {t("workspace.sourceOnly")}
                        </button>
                        <button
                          type="button"
                          aria-pressed={showOverlay}
                          onClick={() => setShowOverlay(true)}
                        >
                          {t("workspace.overlay")}
                        </button>
                      </div>
                    )}
                    {job.status === "succeeded" && (
                      <ImageCompare
                        title={t("workspace.compare")}
                        sources={[job.source_url]}
                        sourceLabel={t("workspace.uploaded")}
                        result={`/api/jobs/${job.id}/drawing/svg`}
                        resultLabel={t("workspace.generated")}
                      />
                    )}
                  </div>
                )}
                {canViewOverlay && showOverlay ? (
                  <SourceOverlay key={job.id} job={job} />
                ) : (
                  <div className="source-image">
                    <img
                      src={job.source_url}
                      alt={t("workspace.originalOf", { title })}
                    />
                  </div>
                )}
              </div>
            )}
            {tab === "activity" &&
              job &&
              (job.result?.failure?.code === "input_image_rejected" ? (
                <section
                  className="input-rejected"
                  aria-label={t("stage.replace_source")}
                >
                  <img src={job.source_url} alt={t("workspace.source")} />
                  <h2>{t("workspace.replace")}</h2>
                  <p>{generationError(job, t)}</p>
                  <p>{job.result.input_check?.evidence}</p>
                  <button
                    className="primary-button"
                    onClick={() => onCreate(job)}
                  >
                    {t("workspace.replaceImage")}
                  </button>
                  <small>{t("workspace.preserved")}</small>
                </section>
              ) : (
                <Activity job={job} events={projects.events} />
              ))}
            {tab === "assets" && (
              <Deliverables
                key={job.id}
                onShare={() => {
                  setTab("design");
                  setShareRequested(true);
                }}
                job={job}
                projects={projects}
                onEdit={() => setTab("edit")}
                onCapture={() => {
                  setCaptureRequested(true);
                  setTab("design");
                }}
              />
            )}
          </div>
          <div className="workspace-bottom">
            <span>
              <i />
              {job
                ? job.status === "succeeded"
                  ? t("workspace.saved")
                  : t("workspace.savedSource")
                : imported
                  ? t("workspace.localOnly")
                  : t("workspace.explore")}
            </span>
            <span>
              {job
                ? t("workspace.id", { id: id.slice(0, 8) })
                : t("workspace.render")}
            </span>
          </div>
        </div>
        <WorkspaceSidebar
          label={t("workspace.sidebar")}
          className="inspector"
          id={`inspector-${id}`}
          hidden={!inspectorVisible}
        >
          <div className="inspector-tabs">
            {[
              hasModel && tab === "design" && ["rooms", t("roam.rooms")],
              ["overview", t("workspace.overview")],
              tab === "design" && ["design", t("workspace.appearance")],
              ["task", t("workspace.task")],
            ]
              .filter(Boolean)
              .map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={panel === key ? "active" : ""}
                  aria-pressed={panel === key}
                  onClick={() => setPanel(key)}
                >
                  {label}
                </button>
              ))}
            <button
              className="inspector-close"
              aria-label={t("workspace.collapse")}
              onClick={() => setInspectorOpen(false)}
            >
              <X size={17} />
            </button>
          </div>
          <div
            className="inspector-content"
            data-panel={panel}
            role={panel === "overview" ? "region" : undefined}
            aria-label={
              panel === "overview" ? t("workspace.summary") : undefined
            }
            tabIndex={panel === "overview" ? 0 : undefined}
          >
            {panel === "rooms" ? (
              <RoomPanel
                id={id}
                rooms={rooms}
                roomView={roomView}
                roomIsolated={roomIsolated}
                setRoomIsolated={setRoomIsolated}
                loading={loading}
                setNotice={setNotice}
                viewer={viewer}
                selectRoom={selectRoom}
              />
            ) : panel === "overview" ? (
              <OverviewPanel
                active={active}
                job={job}
                projects={projects}
                onCreate={onCreate}
                imported={imported}
                hasModel={hasModel}
                setTab={setTab}
                setPanel={setPanel}
                setInspectorOpen={setInspectorOpen}
                mobile={mobile}
                busy={busy}
                setBusy={setBusy}
                setActionError={setActionError}
                setImproving={setImproving}
              />
            ) : panel === "design" ? (
              <AppearancePanel
                job={job}
                imported={imported}
                onImportModel={onImportModel}
                id={id}
                rooms={rooms}
                setFloorRequest={setFloorRequest}
                hasModel={hasModel}
                setTab={setTab}
                thumbs={thumbs}
                settings={settings}
                reset={reset}
                selectMaterial={selectMaterial}
                studio={studio}
              />
            ) : (
              <TaskPanel
                job={job}
                projects={projects}
                onCreate={onCreate}
                parentId={parentId}
                hasModel={hasModel}
                tab={tab}
                setActionError={setActionError}
                initialModel={initialModel}
              />
            )}
          </div>
          {job && job.status !== "succeeded" && (
            <TaskRecovery
              job={job}
              onConnections={onConnections}
              busy={busy}
              actionError={actionError}
              setRetrying={setRetrying}
              action={action}
            />
          )}
        </WorkspaceSidebar>
      </div>
      {notice && (
        <div className="toast" role="status">
          {displayApiError(notice, t)}
        </div>
      )}
      {improving && (
        <Modal
          title={t("workspace.improve")}
          onClose={() => !busy && setImproving(false)}
          className="improvement-dialog"
        >
          <fieldset disabled={busy} className="improvement-options">
            <legend>{t("workspace.choose")}</legend>
            {[
              [
                "restructure",
                t("workspace.structure"),
                t("workspace.structureHint"),
              ],
              [
                "refine",
                t("workspace.furniture"),
                t("workspace.furnitureHint"),
              ],
              ["rebuild", t("tasks.update"), t("workspace.updateHint")],
            ].map(([value, label, description]) => (
              <label key={value}>
                <input
                  type="radio"
                  name="improvement"
                  checked={improvement === value}
                  onChange={() => setImprovement(value)}
                />
                <span>
                  <b>{label}</b>
                  <small>{description}</small>
                </span>
              </label>
            ))}
          </fieldset>
          {actionError && (
            <p role="alert" className="field-error">
              {actionError}
            </p>
          )}
          <button
            className="primary-button full-width"
            disabled={busy}
            onClick={() => action(improvement)}
          >
            {busy ? t("workspace.creating") : t("workspace.newVersion")}
          </button>
        </Modal>
      )}
      {retrying && job && (
        <RetryDialog
          job={job}
          projects={projects}
          onClose={() => setRetrying(false)}
        />
      )}
      {captureRequested && active && tab === "design" && !modelError && (
        <CaptureDialog
          key={url}
          title={title}
          id={id}
          viewer={viewer}
          loading={loading}
          onClose={() => setCaptureRequested(false)}
        />
      )}
      {sharing && job && (
        <ShareExport
          job={job}
          viewer={viewer}
          rooms={rooms}
          roomId={roomIsolated ? roomView : null}
          onClose={() => setSharing(false)}
        />
      )}
    </div>
  );
}

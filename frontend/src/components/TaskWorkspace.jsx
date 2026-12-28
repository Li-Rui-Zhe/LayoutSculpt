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
import { useStudio } from "../hooks/useStudio.js";
import { showcase } from "../catalog.js";
import { terminal } from "../api.js";
import { projectParent, usesWhiteModel } from "../projects.js";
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
  const id = job?.id || "sample";
  const parentId = job && projectParent(job);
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
  const [requestedTab, setTab] = useUrlContext(
    "tab",
    () => {
      try {
        const saved = sessionStorage.getItem(`workspace-tab:${id}`);
        return ["design", "source", "activity", "assets", "edit"].includes(
          saved,
        ) && hasModel
          ? saved
          : hasModel
            ? "design"
            : "activity";
      } catch {
        return hasModel ? "design" : "activity";
      }
    },
    active,
  );
  // 旧链接可能指向已结束的审核页，示例和本地模型也没有任务页签。
  const staleTab = !job || (requestedTab === "review" && !reviewing);
  const tab = staleTab ? (hasModel ? "design" : "activity") : requestedTab;
  useEffect(() => {
    if (active && tab !== requestedTab) setTab(tab);
  }, [active, tab, requestedTab, setTab]);
  useEffect(() => {
    try {
      sessionStorage.setItem(`workspace-tab:${id}`, tab);
    } catch {}
  }, [id, tab]);
  const editRequest =
    job?.status === "succeeded"
      ? placementRequest || boundaryRequest || diyMode
      : reviewing && (boundaryRequest || (active && reviewEditorRequest));
  useEffect(() => {
    if (editRequest) setTab("edit");
  }, [editRequest, setTab]);
  const editingRoamLayout = !!onReturnFromLayout;
  useEffect(() => {
    if (editingRoamLayout) setTab("edit");
  }, [editingRoamLayout, setTab]);
  const [selectedPanel, setPanel] = useState(hasModel ? "rooms" : "task");
  // 房间和外观依赖三维视口，查看图纸、记录和成果时保留预览页的选择。
  const panel =
    tab !== "design" && ["rooms", "design"].includes(selectedPanel)
      ? "task"
      : selectedPanel;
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
  const [inspectorOpen, setInspectorOpen] = useState(
    () => !matchMedia("(max-width: 1000px)").matches,
  );
  const [mobile, setMobile] = useState(
    () => matchMedia("(max-width: 1000px)").matches,
  );
  // 漫游只临时隐藏面板，不改用户原来的展开状态或选中页签。
  const inspectorVisible = inspectorOpen && !tour;
  useEffect(() => {
    const media = matchMedia("(max-width: 1000px)");
    const change = () => {
      setMobile(media.matches);
      if (media.matches) setInspectorOpen(false);
    };
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, [!!tour]);
  useEffect(() => {
    if (!inspectorOpen || !active || tour) return;
    const close = (event) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !document.querySelector("dialog[open]")
      ) {
        setInspectorOpen(false);
        host.current?.querySelector(".workspace-tools button")?.focus();
      }
    };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [inspectorOpen, active, tour]);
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
  const [actionError, setActionError] = useState("");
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
  const previousStatus = useRef(job?.status);
  useEffect(() => {
    if (job?.status !== previousStatus.current) {
      setTab((current) =>
        job?.status === "succeeded" && ["assets", "source"].includes(current)
          ? current
          : job?.status === "succeeded"
            ? "design"
            : job?.status === "awaiting_review"
              ? "review"
              : "activity",
      );
      setPanel(job?.status === "succeeded" ? "overview" : "task");
      setInspectorOpen(!matchMedia("(max-width: 1000px)").matches);
      previousStatus.current = job?.status;
    }
  }, [job?.status]);
  useEffect(() => {
    if (!active || tab !== "design" || modelError) setCaptureRequested(false);
  }, [active, tab, modelError]);
  const viewer = useRef(null),
    host = useRef(null);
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
      setNotice("调整好角度后，点击「取景」进入效果图工作室。");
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
    job?.name
      .replace(/(?: · (?:优化方案|效果更新|结构复核))+$/, "")
      .replace(/\.(png|jpe?g|webp)$/i, "") ||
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
      setActionError(e.message);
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
        throw Error("当前视角尚未就绪");
      onInteriorView({
        image,
        projectId: id,
        title,
        room: tour?.room,
        roomName: rooms.find((room) => room.id === (tour?.room || roomView))
          ?.name,
        framing: tour ? "walkthrough" : undefined,
        lighting: state.preset,
      });
    } catch {
      setNotice("当前视角无法截图，请等模型加载完成后重试。");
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
        <h1 title={job?.name || title}>{title}</h1>
        {imported ? (
          <span className="status-badge">
            <Box size={11} aria-hidden="true" />
            本地导入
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
              title="调整墙体、门窗与家具"
              onClick={() => setTab("edit")}
            >
              <PencilRuler size={16} />
              <span>编辑布局</span>
            </button>
          ) : (
            !editingRoamLayout && (
              <button
                className="secondary-button export-button"
                aria-label="导出成果"
                onClick={() => setTab("assets")}
              >
                <Download size={15} />
                <span>导出成果</span>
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
          {job.record_warning}
        </p>
      )}
      {tab === "edit" && job && (
        <ProgressBoundary label="正在打开人工设计…">
          <ManualEditor
            key={editingRoamLayout ? job.id + "-roam" : job.id}
            onLayoutSaved={onReturnFromLayout}
            job={job}
            active={active}
            projects={projects}
            designMode={diyMode}
            onDesignModeChange={onDiyModeChange}
            placementRequest={placementRequest}
            onPlacementConsumed={onPlacementConsumed}
            boundaryRequest={boundaryRequest}
            onBoundaryConsumed={onBoundaryConsumed}
            onArchitectureContext={onArchitectureContext}
            surfaceRequest={materialRequest?.edit ? materialRequest : null}
            onSurfaceConsumed={onMaterialConsumed}
            floorRequest={floorRequest}
            onFloorConsumed={() => setFloorRequest(null)}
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
          {job?.status === "succeeded" && actionError && !improving && (
            <div className="form-error" role="alert">
              {actionError}
            </div>
          )}
          {tab === "design" && reviewIncomplete && (
            <div className="delivery-notice" role="status">
              <TriangleAlert size={17} />
              <p>AI 复核未完成，请对照原图检查墙线和门窗。</p>
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  setShowOverlay(true);
                  setTab("source");
                }}
              >
                核对原图 <ArrowRight size={13} />
              </button>
            </div>
          )}
          {currentResult?.delivery_notice && (
            <div className="delivery-notice" role="status">
              <TriangleAlert size={17} />
              <p>{currentResult.delivery_notice}</p>
              <button
                className="text-button"
                disabled={busy}
                title="基于已保存方案建立家具版本，保留当前方案和人工草稿"
                onClick={() => action("refine")}
              >
                继续布置家具 <ArrowRight size={13} />
              </button>
            </div>
          )}
          <nav className="workspace-tabs" aria-label="任务工作区内容">
            {[
              ["design", Box, "设计预览"],
              ["source", Image, "原始户型"],
              ["activity", ListChecks, "生成记录"],
              ["assets", FolderDown, "交付成果"],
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
                aria-label="方案面板"
                title={
                  tab === "design" ? "房间、概览、外观与任务" : "概览与任务"
                }
                aria-expanded={inspectorVisible}
                aria-controls={`inspector-${id}`}
                className={inspectorVisible ? "active" : ""}
                onClick={() => setInspectorOpen(!inspectorOpen)}
              >
                <SlidersHorizontal size={15} />
                <span className="tool-label">
                  <span>方案</span>面板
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
                successLabel="空间已载入"
                label={
                  hasModel || initialModel
                    ? "正在载入空间"
                    : "你的空间正在构建中"
                }
                detail={
                  hasModel || initialModel
                    ? whiteModel
                      ? "正在载入白模，方便核对房间布局和家具位置。"
                      : "加载精细模型与材质，为你还原空间细节。"
                    : job?.stage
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
                  生成中<span>三维初稿</span>
                </div>
              )}
              {completedUrl &&
                completedUrl === url &&
                job?.status === "succeeded" &&
                !loading &&
                !modelError && (
                  <div className="generation-chip is-complete" role="status">
                    <CircleCheck size={17} aria-hidden="true" />
                    设计生成完成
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
                    {view === "top" ? "平面俯视" : "三维空间"}
                    <small>
                      {job
                        ? "当前任务独立预览"
                        : imported
                          ? "本地导入预览"
                          : "示例模型"}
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
                    <span>拖动旋转 · 滚轮缩放</span>
                    <span>右键平移</span>
                  </div>
                  {modelError && (
                    <div className="canvas-error" role="alert">
                      <h3>模型暂时无法显示</h3>
                      <p>{modelError}</p>
                      <button
                        className="secondary-button"
                        onClick={() => {
                          setModelError("");
                          setTab(job ? "source" : "design");
                          if (!job) onClearImport();
                        }}
                      >
                        {" "}
                        {job ? "查看原始户型" : "返回示例"}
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
                      <p>{modelError}</p>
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
                          ? "本次生成未完成"
                          : "任务已取消"}
                      </h2>
                      <p>{job.stage}</p>
                    </>
                  ) : (
                    <p>{job.stage}</p>
                  )}
                  <button
                    className="secondary-button"
                    onClick={() => setTab("activity")}
                  >
                    查看生成记录 <ArrowRight size={14} />
                  </button>
                </div>
              )}
            </div>
            {tab === "source" && job && (
              <div className="source-page">
                <div className="section-heading">
                  <h2>原始户型图</h2>
                  <a
                    className="text-button"
                    href={job.source_url}
                    download={`${title}-原始户型.png`}
                  >
                    <Download size={14} />
                    保存原图
                  </a>
                </div>
                {(canViewOverlay || job.status === "succeeded") && (
                  <div className="source-toolbar">
                    {canViewOverlay && (
                      <div
                        className="review-view-tabs"
                        role="group"
                        aria-label="原始户型显示方式"
                      >
                        <button
                          type="button"
                          aria-pressed={!showOverlay}
                          onClick={() => setShowOverlay(false)}
                        >
                          只看原图
                        </button>
                        <button
                          type="button"
                          aria-pressed={showOverlay}
                          onClick={() => setShowOverlay(true)}
                        >
                          原图叠加
                        </button>
                      </div>
                    )}
                    {job.status === "succeeded" && (
                      <ImageCompare
                        title="原图与平面成果对照"
                        sources={[job.source_url]}
                        sourceLabel="上传的户型图"
                        result={`/api/jobs/${job.id}/drawing/svg`}
                        resultLabel="生成的平面图"
                      />
                    )}
                  </div>
                )}
                {canViewOverlay && showOverlay ? (
                  <SourceOverlay key={job.id} job={job} />
                ) : (
                  <div className="source-image">
                    <img src={job.source_url} alt={`${title}的原始户型图`} />
                  </div>
                )}
              </div>
            )}
            {tab === "activity" &&
              job &&
              (job.result?.failure?.code === "input_image_rejected" ? (
                <section className="input-rejected" aria-label="请更换户型图">
                  <img src={job.source_url} alt="本次上传的原图" />
                  <h2>换一张更合适的户型图</h2>
                  <p>{job.error}</p>
                  <p>{job.result.input_check?.evidence}</p>
                  <button
                    className="primary-button"
                    onClick={() => onCreate(job)}
                  >
                    更换图片
                  </button>
                  <small>风格与设计要求会保留，无需重新填写。</small>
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
                  ? "任务与成果已保存到本机"
                  : "任务与原图已保存到本机"
                : imported
                  ? "本地模型 · 仅在当前页面预览"
                  : "示例空间 · 自由探索"}
            </span>
            <span>
              {job ? `独立工作区 · ${id.slice(0, 8)}` : "Three.js 实时渲染"}
            </span>
          </div>
        </div>
        <WorkspaceSidebar
          label="三维工作区侧栏"
          className="inspector"
          id={`inspector-${id}`}
          hidden={!inspectorVisible}
        >
          <div className="inspector-tabs">
            {[
              hasModel && tab === "design" && ["rooms", "房间"],
              ["overview", "概览"],
              tab === "design" && ["design", "外观"],
              ["task", "任务"],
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
              aria-label="收起设置面板"
              onClick={() => setInspectorOpen(false)}
            >
              <X size={17} />
            </button>
          </div>
          <div
            className="inspector-content"
            data-panel={panel}
            role={panel === "overview" ? "region" : undefined}
            aria-label={panel === "overview" ? "方案概览内容" : undefined}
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
          {notice}
        </div>
      )}
      {improving && (
        <Modal
          title="改进当前方案"
          onClose={() => !busy && setImproving(false)}
          className="improvement-dialog"
        >
          <fieldset disabled={busy} className="improvement-options">
            <legend>选择这次需要改进的内容</legend>
            {[
              [
                "restructure",
                "核对户型结构",
                "重新对照原图检查墙体、房间和门窗，确认后生成新版本。",
              ],
              [
                "refine",
                "重新布置家具",
                "保留墙体与门窗，重新规划家具和照明。",
              ],
              [
                "rebuild",
                "更新三维效果",
                "使用当前布局重新建模，更新材质和构件细节。",
              ],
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
            {busy ? "正在创建版本…" : "创建改进版本"}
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

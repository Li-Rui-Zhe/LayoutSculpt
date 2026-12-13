import RoomIcon from "./RoomIcon.jsx";
import { ComparisonButton, ReferencePlan } from "./InlineComparison.jsx";
import ImageCompare from "./ImageCompare.jsx";
import OperationStatus from "./OperationStatus.jsx";
import TaskProgress from "./TaskProgress.jsx";
import InitialPreviewStatus from "./InitialPreviewStatus.jsx";
import EnvironmentPicker from "./EnvironmentPicker.jsx";
import CutawayHint from "./CutawayHint.jsx";
import ProgressBoundary from "./ProgressBoundary.jsx";
import { lazy, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Box,
  Image,
  ListChecks,
  FolderDown,
  Download,
  Sparkles,
  Focus,
  PanelsTopLeft,
  Footprints,
  Bookmark,
  History,
  Undo2,
  Redo2,
  Plus,
  Minus,
  Maximize,
  Check,
  ArrowUpRight,
  RotateCcw,
  Square,
  SlidersHorizontal,
  Upload,
  ArrowRight,
  PencilRuler,
  TriangleAlert,
  X,
} from "lucide-react";
import Deliverables from "./Deliverables.jsx";
import ShareExport from "./ShareExport.jsx";
import Viewport from "./Viewport.jsx";
import RoomTourOverlay from "./RoomTourOverlay.jsx";
import Modal from "./Modal.jsx";
import { MaterialDock } from "./Materials.jsx";
import { useStudio, initialStudio } from "../hooks/useStudio.js";
import { effortLabel } from "../hooks/useModels.js";
import { showcase } from "../catalog.js";
import { terminal } from "../api.js";
import { projectParent } from "../projects.js";
import { StatusBadge } from "./TaskRail.jsx";
import WorkspaceSidebar from "./WorkspaceSidebar.jsx";
const ManualEditor = lazy(() => import("../editor/ManualEditor.jsx"));
import StructureReview from "./StructureReview.jsx";
import SourceOverlay from "./SourceOverlay.jsx";
import RetryDialog from "./RetryDialog.jsx";
import { generationError } from "../hooks/modelSelection.js";
import { useUrlContext } from "../hooks/urlContext.js";
import { materialSelection } from "../materials/assignments.js";

const defaultSettings = {
  shadows: true,
  rotate: false,
  grid: false,
  cutaway: true,
};
export function IconButton({
  label,
  icon: Icon,
  onClick,
  disabled = false,
  active = false,
}) {
  return (
    <button
      type="button"
      className={`icon-button ${active ? "active" : ""}`}
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
    >
      <Icon size={17} aria-hidden="true" />
    </button>
  );
}
function stagesFor(job) {
  if (job?.restructure_of)
    return [
      ["读取原图与现有结构", 5],
      ["复核墙体与门窗", 40],
      ["规划家具布置", 58],
      ["构建三维模型", 82],
      ["成果交付", 100],
    ];
  if (job?.refine_of)
    return [
      ["保留原户型结构", 5],
      ["重新规划家具", 58],
      ["构建三维模型", 82],
      ["成果交付", 100],
    ];
  if (job?.edited_of)
    return [
      ["读取人工设计", 5],
      ["生成三维版本", 82],
      ["成果交付", 100],
    ];
  return job?.rebuild_of
    ? [
        ["复用户型布局", 5],
        ["更新三维效果", 82],
        ["成果交付", 100],
      ]
    : [
        ["识别户型结构", 12],
        ...(job?.options.collaboration !== false ? [["复核空间关系", 40]] : []),
        ["规划家具布置", 58],
        ["构建三维模型", 82],
        ["成果交付", 100],
      ];
}
function Pipeline({ job }) {
  const steps = stagesFor(job);
  return (
    <ol className="task-pipeline">
      {steps.map(([name, threshold], index) => {
        const reviewIncomplete =
          threshold === 40 &&
          ["timed_out", "incomplete"].includes(job?.result?.ai_review?.status);
        const done =
          job?.status === "succeeded" ||
          job?.progress >= (steps[index + 1]?.[1] ?? 100);
        const active = !done && job?.progress >= threshold;
        return (
          <li
            key={name}
            className={
              reviewIncomplete
                ? "review-incomplete"
                : done
                  ? "done"
                  : active
                    ? "current"
                    : ""
            }
          >
            <span className="pipeline-step-marker">
              {reviewIncomplete ? (
                <TriangleAlert size={13} />
              ) : done ? (
                <Check size={13} />
              ) : (
                String(index + 1).padStart(2, "0")
              )}
            </span>
            <b>
              {reviewIncomplete
                ? "AI 复核未完成"
                : threshold === 40 &&
                    job?.result?.ai_review?.status === "estimated"
                  ? "AI 已定稿，部分结构为估算"
                  : name}
            </b>
          </li>
        );
      })}
    </ol>
  );
}
function Activity({ job, events }) {
  return (
    <section className="activity-page">
      <div className="section-heading">
        <h2>生成记录</h2>
        <StatusBadge status={job.status} />
      </div>
      <TaskProgress job={job} />
      <Pipeline job={job} />
      <div className="activity-intro">
        <p>任务 #{job.id.slice(0, 8).toUpperCase()}</p>
      </div>
      <div className="activity-list" aria-live="polite">
        {events.length ? (
          events.map((event) => (
            <div key={event.id}>
              <span className="activity-dot" />
              <time>
                {new Date(event.created_at).toLocaleTimeString("zh-CN")}
              </time>
              <div>
                {event.agent && <b>{event.agent}</b>}
                <p>{generationError(event.message)}</p>
              </div>
            </div>
          ))
        ) : (
          <div className="muted">正在同步本任务的生成记录…</div>
        )}
      </div>
      {job.error && (
        <div className="form-error" role="alert">
          {generationError(job.error)}
        </div>
      )}
    </section>
  );
}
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
  const { state, update, undo, redo, canUndo, canRedo, storageError } =
    useStudio(id);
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
  useEffect(() => {
    if (diyMode && job?.status === "succeeded") setTab("edit");
  }, [diyMode, job?.status]);
  useEffect(() => {
    if (placementRequest && job?.status === "succeeded") setTab("edit");
  }, [placementRequest, job?.status]);
  useEffect(() => {
    if (
      boundaryRequest &&
      ["succeeded", "awaiting_review"].includes(job?.status)
    )
      setTab("edit");
  }, [boundaryRequest, job?.status]);
  useEffect(() => {
    if (active && reviewing && reviewEditorRequest) setTab("edit");
  }, [reviewEditorRequest, reviewing]);
  const editingRoamLayout = !!onReturnFromLayout;
  useEffect(() => {
    if (editingRoamLayout) setTab("edit");
  }, [editingRoamLayout, setTab]);
  const [selectedPanel, setPanel] = useState(hasModel ? "rooms" : "task");
  // 房间和外观依赖三维视口，查看图纸、记录和成果时保留预览页的选择。
  const panel = tab !== "design" && ["rooms", "design"].includes(selectedPanel)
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
      if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector("dialog[open]")) {
        setInspectorOpen(false);
        host.current?.querySelector(".workspace-tools button")?.focus();
      }
    };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [inspectorOpen, active, tour]);
  const [loading, setLoading] = useState(true);
  const [spaceVisible, setSpaceVisible] = useState(false);
  const [modelError, setModelError] = useState("");
  useEffect(() => {
    if (!loading && roomView && rooms.some((r) => r.id === roomView))
      viewer.current?.focusRoom(roomView, false);
  }, [loading, rooms]);
  const [zoom, setZoom] = useState(100);
  const [thumbs, setThumbs] = useState({});
  const [view, setView] = useState("perspective");
  const [capture, setCapture] = useState("");
  const [captureError, setCaptureError] = useState("");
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
    if (captureRequested && tab === "design" && !loading && !modelError) {
      exportImage();
      setCaptureRequested(false);
    }
  }, [captureRequested, tab, loading, modelError]);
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
  const settings = { ...defaultSettings, ...state.settings };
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
  const canViewOverlay =
    job?.status === "succeeded" &&
    currentResult?.source_alignment_url &&
    currentResult?.layout_url;
  const initialModel = !hasModel && currentResult?.preview?.model_url;
  useEffect(() => {
    if (initialModel)
      setTab((current) => (current === "activity" ? "design" : current));
  }, [initialModel]);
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
  const exportImage = (maxDimension = 2048) => {
    try {
      const image = viewer.current?.snapshot({ maxDimension });
      if (!image) throw Error("模型尚未准备好，请稍后再导出。");
      setCapture(image);
      setCaptureError("");
    } catch (error) {
      const message =
        "图片导出未完成，当前设计已保留。请稍后重试或使用较低清晰度。";
      if (capture) setCaptureError(message);
      else setActionError(message);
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
        <StatusBadge status={job?.status} />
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
          ) : !editingRoamLayout && (
            <button
              className="secondary-button export-button"
              aria-label="导出成果"
              onClick={() => setTab("assets")}
            >
              <Download size={15} />
              <span>导出成果</span>
            </button>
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
                title={tab === "design" ? "房间、概览、外观与任务" : "概览与任务"}
                aria-expanded={inspectorVisible}
                aria-controls={`inspector-${id}`}
                className={inspectorVisible ? "active" : ""}
                onClick={() => setInspectorOpen(!inspectorOpen)}
              >
                <SlidersHorizontal size={15} />
                <span className="tool-label"><span>方案</span>面板</span>
              </button>
            </div>
          </nav>
          <div
            className={`work-surface ${tab === "design" ? "canvas-surface" : ""} ${tour ? "tour-active" : ""}`}
          >
            <div className="design-panel" data-compare={comparePlan && !!job?.source_url && !tour} hidden={tab !== "design"}>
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
                  job?.status === "cancelled" ||
                  (job?.status === "awaiting_review" &&
                    !initialModel &&
                    !hasModel)
                }
                operationKey={job?.id || url}
                className="canvas-loading"
                background={spaceVisible}
                successLabel={initialModel ? "建筑初稿已就绪" : "空间已就绪"}
                label={
                  hasModel || initialModel
                    ? "正在载入空间"
                    : "你的空间正在构建中"
                }
                detail={
                  hasModel || initialModel
                    ? "加载精细模型与材质，为你还原空间细节。"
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
              {hasModel ? (
                <>
                  <Viewport
                    ref={viewer}
                    url={url}
                    active={active && tab === "design"}
                    state={state}
                    settings={settings}
                    onLoading={(v) => {
                      setLoading(v);
                      if (!v) setSpaceVisible(true);
                      if (v) setRoomIsolated(false);
                    }}
                    onView={setView}
                    onError={(message) => {
                      setModelError(message);
                      if (message) setSpaceVisible(false);
                    }}
                    onZoom={setZoom}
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
                  <div className="canvas-actionbar">
                    <div className="canvas-controls">
                      <div>
                        <button
                          aria-pressed={view === "perspective"}
                          className={view === "perspective" ? "active" : ""}
                          onClick={() => reset()}
                        >
                          <Box size={14} />
                          三维
                        </button>
                        <button
                          aria-pressed={view === "top"}
                          className={view === "top" ? "active" : ""}
                          onClick={() => reset(true)}
                        >
                          <PanelsTopLeft size={15} aria-hidden="true" />
                          俯视
                        </button>
                      </div>
                      <IconButton
                        label="居中并适配户型"
                        icon={Focus}
                        onClick={() => reset(view === "top")}
                      />
                      <span />
                      <IconButton
                        label="缩小"
                        icon={Minus}
                        onClick={() => viewer.current?.zoom(1 / 1.12)}
                      />
                      <span className="zoom-value">{zoom}%</span>
                      <IconButton
                        label="放大"
                        icon={Plus}
                        onClick={() => viewer.current?.zoom(1.12)}
                      />
                    </div>
                    <div
                      className="wall-display-options"
                      role="group"
                      aria-label="墙体显示方式"
                    >
                      <div className="wall-display-switch">
                        {[
                          [true, "剖切展示", "剖切展示", "查看室内布局与家具"],
                          [false, "完整墙体", "完整墙体", "查看完整墙高与门窗"],
                        ].map(([cutaway, label, accessibleLabel, title]) => (
                          <button
                            key={label}
                            type="button"
                            aria-label={accessibleLabel}
                            aria-pressed={settings.cutaway === cutaway}
                            title={title}
                            className={
                              settings.cutaway === cutaway ? "active" : ""
                            }
                            disabled={loading || !!modelError}
                            onClick={() => {
                              if (settings.cutaway !== cutaway)
                                update({ settings: { ...settings, cutaway } });
                            }}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      {settings.cutaway && <CutawayHint />}
                    </div>
                    {job?.source_url && (
                      <ComparisonButton label="原图与三维对照" active={comparePlan}
                        onClick={() => setComparePlan(!comparePlan)} />
                    )}
                    <div className="canvas-toolbar">
                      <EnvironmentPicker
                        value={state.preset}
                        onChange={(preset) => update({ preset })}
                      />
                      <span />
                      <IconButton
                        label="撤销"
                        icon={Undo2}
                        onClick={undo}
                        disabled={!canUndo}
                      />
                      <IconButton
                        label="重做"
                        icon={Redo2}
                        onClick={redo}
                        disabled={!canRedo}
                      />
                      <span />
                      <IconButton
                        label="导出当前效果图"
                        icon={Download}
                        onClick={() => exportImage()}
                        disabled={loading || !!modelError}
                      />
                      <button
                        type="button"
                        className="icon-button interior-capture-entry"
                        title="用当前视角作为效果图底图"
                        aria-label="用当前视角生成效果图"
                        onClick={selectInteriorView}
                        disabled={loading || !!modelError}
                      >
                        <Sparkles size={16} aria-hidden="true" />
                        <span>取景<span className="capture-detail">出图</span></span>
                      </button>
                      <IconButton
                        label="全屏工作区"
                        icon={Maximize}
                        onClick={() => {
                          const action = document.fullscreenElement
                            ? document.exitFullscreen()
                            : host.current.requestFullscreen();
                          action.catch(() => setNotice("当前浏览器不支持全屏"));
                        }}
                      />
                    </div>
                  </div>
                  {comparePlan && job?.source_url && !tour && <ReferencePlan key={job.source_url} src={job.source_url} />}
                  <div className="room-view-tools">
                    <button
                      className="tour-entry"
                      title="进入房间，从室内视角自由走动"
                      disabled={loading || !!modelError || !rooms.length}
                      onClick={() => {
                        if (viewer.current?.startTour(roomView)) {
                          setRoomIsolated(false);
                        } else
                          setNotice(
                            "这个模型暂未找到合适的室内落脚位置。请确认有房间边界，并为家具之间留出空间；仍可使用鸟瞰查看。",
                          );
                      }}
                    >
                      <Footprints size={16} aria-hidden="true" />
                      室内行走
                    </button>

                    <button
                      disabled={loading || !!modelError}
                      title="记住当前视角，稍后可一键恢复"
                      onClick={() => {
                        const value = viewer.current?.cameraState();
                        if (!value) {
                          setNotice(
                            "三维场景尚未就绪，请加载完成后再保存镜头。",
                          );
                          return;
                        }
                        setSavedCamera(value);
                        try {
                          localStorage.setItem(
                            `camera:${id}`,
                            JSON.stringify(value),
                          );
                          setNotice(
                            "镜头已保存，可点击“恢复镜头”返回当前视角。",
                          );
                        } catch {
                          setNotice(
                            "镜头已保留在当前页面；浏览器存储不可用，关闭页面后不会保留。",
                          );
                        }
                      }}
                    >
                      <Bookmark size={15} aria-hidden="true" />
                      保存镜头
                    </button>
                    <button
                      hidden={!savedCamera}
                      disabled={loading}
                      onClick={() => viewer.current?.restoreCamera(savedCamera)}
                    >
                      <History size={15} aria-hidden="true" />
                      恢复镜头
                    </button>
                  </div>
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
                      <div className="review-view-tabs" role="group" aria-label="原始户型显示方式">
                        <button type="button" aria-pressed={!showOverlay} onClick={() => setShowOverlay(false)}>
                          只看原图
                        </button>
                        <button type="button" aria-pressed={showOverlay} onClick={() => setShowOverlay(true)}>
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
            {hasModel && tab === "design" && (
              <button
                type="button"
                className={panel === "rooms" ? "active" : ""}
                aria-pressed={panel === "rooms"}
                onClick={() => setPanel("rooms")}
              >
                房间
              </button>
            )}

            <button
              className={panel === "overview" ? "active" : ""}
              aria-pressed={panel === "overview"}
              onClick={() => setPanel("overview")}
            >
              概览
            </button>
            {tab === "design" && (
              <button
                className={panel === "design" ? "active" : ""}
                aria-pressed={panel === "design"}
                onClick={() => setPanel("design")}
              >
                外观
              </button>
            )}
            <button
              className={panel === "task" ? "active" : ""}
              aria-pressed={panel === "task"}
              onClick={() => setPanel("task")}
            >
              任务
            </button>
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
              <section className="model-room-panel" aria-label="三维房间">
                <div className="room-panel-heading">
                  <h2>房间</h2>
                  {rooms.length > 0 && <span>{rooms.length} 个</span>}
                </div>
                {rooms.length > 0 ? (
                  <>
                    <div className="room-views" role="radiogroup" aria-label="定位房间">
                      {[{ id: "", name: "全屋视角" }, ...rooms].map((room) => (
                        <label key={room.id} className="room-view-option">
                          <RoomIcon name={room.name} />
                          <span>{room.name}</span>
                          <input
                            type="radio"
                            name={`room-view-${id}`}
                            value={room.id}
                            checked={roomView === room.id}
                            onChange={() => selectRoom(room.id)}
                          />
                        </label>
                      ))}
                    </div>
                    <button
                      hidden={!roomView}
                      disabled={loading}
                      aria-pressed={roomIsolated}
                      onClick={() => {
                        if (
                          viewer.current?.isolateRoom(
                            roomIsolated ? null : roomView,
                          )
                        )
                          setRoomIsolated(!roomIsolated);
                        else
                          setNotice(
                            "此模型没有可用的房间边界，请保存为新的三维版本后重试。",
                          );
                      }}
                    >
                      {roomIsolated ? "退出房间隔离" : "只看此房间"}
                    </button>
                  </>
                ) : (
                  <p>
                    {loading ? "正在读取房间…" : "当前模型暂无房间可定位。"}
                  </p>
                )}
              </section>
            ) : panel === "overview" ? (
              <div className="overview-panel">
                <div className="overview-heading">
                  <span className="eyebrow">空间方案</span>
                  <h2>
                    {job || imported
                      ? "你的空间方案"
                      : "你的家，可以这样开始。"}
                  </h2>
                  <p>
                    {job || imported
                      ? "从原始户型，查看完整空间。"
                      : "先逛逛这个家，再创造你的。"}
                  </p>
                </div>
                {job?.source_url ? (
                  <button
                    className="source-preview"
                    aria-label="查看原始户型图"
                    onClick={() => {
                      setTab("source");
                      if (mobile) setInspectorOpen(false);
                    }}
                  >
                    <img src={job.source_url} alt="当前方案的原始户型图" />
                    <span>
                      原图对照 <ArrowUpRight size={14} />
                    </span>
                  </button>
                ) : (
                  <div className="sample-overview">
                    <span className="sample-eyebrow">
                      原创样板间 / 光庭系列
                    </span>
                    <h3>{showcase.title.split(" · ")[0]}</h3>
                    <p>把自然光留给生活，把温柔留给夜晚。</p>
                    <div
                      className="sample-palette"
                      aria-label="奶油白、胡桃木、鼠尾草绿配色"
                    >
                      <i style={{ background: "#e9e1ce" }} />
                      <i style={{ background: "#79583e" }} />
                      <i style={{ background: "#87947a" }} />
                      <span>自然 · 温润 · 松弛</span>
                    </div>
                    <div className="sample-features">
                      <span>洞石岛台</span>
                      <span>胡桃木客厅</span>
                      <span>静谧书房</span>
                      <span>花园露台</span>
                    </div>
                  </div>
                )}
                <div className="overview-actions">
                  {!job && (
                    <button
                      className="primary-button full-width"
                      onClick={onCreate}
                    >
                      <Plus size={16} />
                      生成我的户型
                    </button>
                  )}
                  {!job && (
                    <button
                      className="secondary-button full-width"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          const value = await projects.copySample();
                          projects.select(value);
                        } catch (e) {
                          setActionError(e.message);
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      {busy ? "正在准备独立副本…" : "复制示例，开始我的设计"}
                    </button>
                  )}
                  <button
                    className="secondary-button full-width"
                    onClick={() => {
                      setTab("design");
                      setPanel("design");
                    }}
                    disabled={!hasModel}
                  >
                    <SlidersHorizontal size={16} />
                    调整外观
                  </button>
                  {job?.status === "succeeded" && (
                    <button
                      className="text-button full-width"
                      disabled={busy}
                      onClick={() => setImproving(true)}
                    >
                      改进方案 <ArrowRight size={14} />
                    </button>
                  )}
                </div>
                <div className="overview-stats">
                  <div>
                    <strong>
                      {currentResult?.area ??
                        (!job && !imported ? showcase.area : "—")}
                      <small>㎡</small>
                    </strong>
                    <span>户型面积</span>
                  </div>
                  <div>
                    <strong>
                      {currentResult?.room_count ??
                        (!job && !imported ? showcase.room_count : "—")}
                    </strong>
                    <span>{!job && !imported ? "功能分区" : "空间数量"}</span>
                  </div>
                </div>
                {!job && !imported && (
                  <p className="overview-count-note">
                    客厅、餐厅、厨房为连通的开放区域，分别计为功能分区；另含主卧、书房、浴室和露台。
                  </p>
                )}
                {currentResult && (
                  <div className="overview-verification">
                    <h3>结构核对</h3>
                    <p>
                      <span
                        className={`review-dot ${currentResult.consistency?.source_reviewed ? "verified" : "pending"}`}
                      />
                      {currentResult.consistency?.source_kind ===
                      "authored_sample"
                        ? "原创设计示例 · 非图片识别结果"
                        : currentResult.consistency?.source_reviewed
                          ? "原图结构已人工核对"
                          : "原图结构未经人工核对"}
                    </p>
                    <p>
                      <span
                        className={`review-dot ${currentResult.consistency?.geometry_verified ? "verified" : "pending"}`}
                      />
                      {currentResult.consistency?.geometry_verified
                        ? "三维几何校验通过"
                        : "三维几何尚未校验"}
                    </p>
                    {!!currentResult.quality?.issues.length && (
                      <button
                        className="text-button"
                        onClick={() => setPanel("task")}
                      >
                        {currentResult.quality.issues.length} 处问题待查看{" "}
                        <ArrowRight size={13} />
                      </button>
                    )}
                  </div>
                )}
                <p className="overview-footnote">
                  {job
                    ? "当前任务与成果保存在本机"
                    : imported
                      ? "正在预览本地 GLB 文件"
                      : "示例空间可自由探索"}
                </p>
              </div>
            ) : panel === "design" ? (
              <>
                {hasModel && (
                  <div className="inspector-section inspector-materials">
                    <div className="section-heading">
                      <h2>墙面与地板</h2>
                    </div>
                    <MaterialDock
                      state={state}
                      onSelect={selectMaterial}
                      onCategory={(category) => update({ category })}
                      rooms={rooms}
                      onRoom={(floorTarget) => update({ floorTarget })}
                      onSaveFloors={
                        job?.status === "succeeded"
                          ? () => {
                              setFloorRequest({
                                id: crypto.randomUUID(),
                                state: structuredClone(state),
                              });
                              setTab("edit");
                            }
                          : null
                      }
                    />
                  </div>
                )}
                <div className="inspector-section">
                  <div className="section-heading">
                    <h2>空间概览</h2>
                    <Box size={14} />
                  </div>
                  <div className="space-stats">
                    <div>
                      <strong>
                        {currentResult?.area ??
                          (!job && !imported ? showcase.area : "—")}
                        <small>㎡</small>
                      </strong>
                      <span>建筑轮廓面积</span>
                    </div>
                    <div>
                      <strong>
                        {currentResult?.room_count ??
                          (!job && !imported ? showcase.room_count : "—")}
                      </strong>
                      <span>{!job && !imported ? "功能分区" : "识别空间"}</span>
                    </div>
                  </div>
                </div>
                {!hasModel ? (
                  <div className="inspector-section muted">
                    生成完成后，可调整当前任务的材质、光照和显示效果。
                  </div>
                ) : (
                  <>
                    {currentResult?.quality && (
                      <div className="inspector-section">
                        <div className="section-heading">
                          <h2>设计检查</h2>
                          <Check size={14} />
                        </div>
                        <p className="verification-state">
                          {currentResult.consistency?.source_kind ===
                          "authored_sample"
                            ? "原创设计示例 · 非图片识别结果"
                            : currentResult.consistency?.source_reviewed
                              ? "原图结构已人工核对"
                              : "原图结构尚未人工核对"}{" "}
                          ·{" "}
                          {currentResult.consistency?.geometry_verified
                            ? "模型截面校验通过"
                            : "模型尚未执行截面校验"}
                        </p>
                        <p className="field-note">
                          {currentResult.quality.furniture_count} 件家具 ·{" "}
                          {currentResult.quality.decorative_light_count != null
                            ? `${currentResult.quality.editable_light_count} 盏独立灯具 · ${currentResult.quality.decorative_light_count} 处装饰光源`
                            : `${currentResult.quality.light_count} 盏灯`}
                        </p>
                        <p className="field-note">
                          {currentResult.quality.issues.length
                            ? `有 ${currentResult.quality.issues.length} 处结构或摆放问题，详见任务说明。`
                            : "未检测到明显的家具穿墙、重叠或堵门。"}
                        </p>
                      </div>
                    )}
                    <div className="inspector-section">
                      <div className="section-heading">
                        <h2>环境与照明</h2>
                      </div>
                      <EnvironmentPicker
                        inline
                        value={state.preset}
                        thumbnails={thumbs}
                        onChange={(preset) => update({ preset })}
                      />
                      {state.preset === "night" && (
                        <p className="field-note">
                          {id === "sample"
                            ? "切换夜晚，查看空间的暖光照明效果。"
                            : "夜晚由方案中的灯具照明。进入人工设计可调整灯位、亮度和色温。旧任务可更新三维效果以补充照明。"}
                        </p>
                      )}
                      <div className="slider-heading">
                        <label htmlFor="daylight">环境光强度</label>
                        <b>{state.daylight}%</b>
                      </div>
                      <input
                        id="daylight"
                        type="range"
                        min="0"
                        max="100"
                        value={state.daylight}
                        onChange={(e) =>
                          update({ daylight: Number(e.target.value) })
                        }
                      />
                    </div>
                    <div className="inspector-section">
                      <div className="section-heading">
                        <h2>显示设置</h2>
                        <SlidersHorizontal size={14} />
                      </div>
                      {[
                        ["shadows", "模型阴影"],
                        ["rotate", "自动旋转"],
                        ["grid", "地面参考线"],
                      ].map(([key, label]) => (
                        <label className="toggle-row" key={key}>
                          {label}
                          <input
                            type="checkbox"
                            role="switch"
                            checked={settings[key]}
                            onChange={(e) =>
                              update({
                                settings: {
                                  ...settings,
                                  [key]: e.target.checked,
                                },
                              })
                            }
                          />
                        </label>
                      ))}
                      <button
                        className="text-button reset-appearance"
                        onClick={() => {
                          update(structuredClone(initialStudio));
                          reset();
                        }}
                      >
                        <RotateCcw size={12} />
                        重置本任务外观
                      </button>
                    </div>
                    {!job && (
                      <div className="inspector-section">
                        <button
                          className="secondary-button full-width"
                          onClick={onImportModel}
                        >
                          <Upload size={14} />
                          导入本地 GLB
                        </button>
                        <p className="field-note">
                          可预览已有模型，导入文件仅保留在当前页面。
                        </p>
                      </div>
                    )}
                  </>
                )}
              </>
            ) : (
              <>
                {job ? (
                  <>
                    {tab !== "activity" && (
                      <div className="inspector-section">
                        <div className="section-heading">
                          <h2>任务状态</h2>
                          <StatusBadge status={job.status} />
                        </div>
                        {!(
                          tab === "design" &&
                          !hasModel &&
                          !initialModel &&
                          !terminal(job.status)
                        ) && <TaskProgress job={job} />}
                        <Pipeline job={job} />
                      </div>
                    )}
                    <div className="inspector-section">
                      <div className="section-heading">
                        <h2>生成参数</h2>
                        <span>独立快照</span>
                      </div>
                      <dl className="task-parameters">
                        <dt>生成模型</dt>
                        <dd>
                          {job.result?.model || job.options.model || "本地默认"}
                        </dd>
                        <dt>推理强度</dt>
                        <dd>
                          {effortLabel(
                            job.result?.reasoning_effort ||
                              job.options.reasoning_effort,
                          )}
                        </dd>
                        <dt>空间风格</dt>
                        <dd>
                          {
                            {
                              natural: "自然原木",
                              cream: "奶油简约",
                              modern: "现代雅致",
                              custom: "自定义风格",
                            }[job.options.style]
                          }
                          {job.options.style === "custom" && (
                            <p className="field-note">
                              {job.options.style_description}
                            </p>
                          )}
                        </dd>
                        <dt>AI 结构复核</dt>
                        <dd>
                          {job.options.collaboration ? "已启用" : "未启用"}
                        </dd>
                        <dt>家具方案</dt>
                        <dd>
                          {{ basic: "基础几何", library: "精细家具" }[
                            job.result?.furniture?.mode ||
                              job.options.furniture_mode
                          ] || "历史任务未记录"}
                        </dd>
                      </dl>
                      {job.options.notes && (
                        <div className="task-notes">
                          <b>设计要求</b>
                          <p>{job.options.notes}</p>
                        </div>
                      )}
                      {parentId && (
                        <button
                          className="text-button"
                          onClick={async () => {
                            const parent = projects.jobs.find(
                              (j) => j.id === parentId,
                            );
                            if (parent) projects.select(parent);
                            else
                              setActionError(
                                "来源任务暂未加载，请在任务栏中搜索其编号。",
                              );
                          }}
                        >
                          来源任务 #{parentId.slice(0, 6)}{" "}
                          <ArrowUpRight size={12} />
                        </button>
                      )}
                    </div>
                    {job.result && (
                      <div className="inspector-section">
                        <h2>识别说明</h2>
                        <p className="field-note">{job.result.scale_note}</p>
                        {job.result.warnings?.length > 0 && (
                          <details>
                            <summary>
                              查看 {job.result.warnings.length} 条说明
                            </summary>
                            <ul>
                              {job.result.warnings.map((text, i) => (
                                <li key={i}>{text}</li>
                              ))}
                            </ul>
                          </details>
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="inspector-section">
                    <h2>开始你的第一个设计</h2>
                    <p className="field-note">
                      示例用于体验效果。上传自己的户型图，即可建立独立的生成任务。
                    </p>
                    <button
                      className="primary-button full-width"
                      onClick={onCreate}
                    >
                      <Plus size={14} />
                      新建生成任务
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
          {job && job.status !== "succeeded" && (
            <div className="inspector-footer">
              {job.can_review_recognition && (
                <button
                  className="primary-button full-width"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    setActionError("");
                    try {
                      await projects.reviewRecognition(job.id);
                    } catch (error) {
                      setActionError(error.message);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  查看已识别的平面图
                </button>
              )}
              {job.can_recover_structure && (
                <>
                  <p className="field-note">
                    可从已保存的平面结构继续，沿用本次审核设置。
                  </p>
                  <button
                    className="secondary-button full-width"
                    disabled={busy}
                    onClick={() => action("retry", { reuse_structure: true })}
                  >
                    <PencilRuler size={14} />
                    {job.options.review_mode === "preview"
                      ? "用已识别结构继续生成"
                      : "继续核对已识别结构"}
                  </button>
                </>
              )}
              {actionError && (
                <p className="field-error" role="alert">
                  {actionError}
                </p>
              )}
              {job.result?.failure?.code === "input_image_rejected" ? (
                <p className="field-note">
                  原图已保留。请在左侧更换图片后继续，当前图片不会继续建模。
                </p>
              ) : !terminal(job.status) ? (
                <button
                  className="secondary-button full-width"
                  disabled={busy}
                  onClick={() => action("cancel")}
                >
                  <Square size={13} />
                  取消本次生成
                </button>
              ) : (
                <>
                  {["authentication", "quota_exceeded"].includes(
                    job.result?.failure?.code,
                  ) && (
                    <button
                      className="secondary-button full-width"
                      onClick={onConnections}
                    >
                      检查 AI 接入
                    </button>
                  )}
                  <button
                    className="primary-button full-width"
                    disabled={busy}
                    onClick={() =>
                      action("continue", { revision: job.updated_at })
                    }
                  >
                    <RotateCcw size={14} />
                    {busy ? "正在继续…" : "继续生成"}
                  </button>
                  <p className="field-note">
                    沿用原设置，复用有效步骤；已有设计版本保留。
                  </p>
                  <button
                    className="text-button full-width"
                    disabled={busy}
                    onClick={() => setRetrying(true)}
                  >
                    更换模型重新生成
                  </button>
                </>
              )}
              <small>当前任务与其他生成相互独立</small>
            </div>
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
      {capture && (
        <Modal
          title={`${title} · 效果图`}
          className="capture-dialog"
          onClose={() => setCapture("")}
        >
          <img
            className="capture-image"
            src={capture}
            alt="当前任务的三维效果图"
          />
          <p className="field-note">
            默认导出长边 2048 像素，可切换至
            4K；保持当前构图，清晰度受设备纹理上限约束。
          </p>
          {captureError && (
            <p role="alert" className="field-note">
              {captureError}
            </p>
          )}
          <button
            type="button"
            className="secondary-button"
            onClick={() => exportImage(4096)}
          >
            生成 4K 图片
          </button>
          <a
            className="primary-button"
            href={capture}
            download={`${title}-${id.slice(0, 8)}-效果图.png`}
          >
            <Download size={15} />
            保存效果图
          </a>
        </Modal>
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

import ApplySurfaceDialog from "./diy/ApplySurfaceDialog.jsx";
import ProjectTargetSelect from "./library/ProjectTargetSelect.jsx";
import ProgressBoundary from "./components/ProgressBoundary.jsx";
import { lazy, useEffect, useRef, useState } from "react";
import {
  Boxes,
  Plus,
  FolderOpen,
  Ellipsis,
  Box,
  PencilRuler,
  Images,
  Armchair,
  Layers,
  Grid2X2,
  Scan,
  Cable,
  Compass,
  CircleHelp,
} from "lucide-react";
import { useProjects } from "./hooks/useProjects.js";
import TaskRail from "./components/TaskRail.jsx";
import WorkspaceSidebar from "./components/WorkspaceSidebar.jsx";
import TaskWorkspace from "./components/TaskWorkspace.jsx";
import InteriorImageWorkspace from "./components/InteriorImageWorkspace.jsx";
import Modal from "./components/Modal.jsx";
import useInteriorDraft from "./hooks/useInteriorDraft.js";
import GenerationForm from "./components/GenerationForm.jsx";
const AssetLibrary = lazy(() => import("./library/AssetLibrary.jsx"));
const AiConnections = lazy(() => import("./settings/AiConnections.jsx"));
const RealRoam = lazy(() => import("./components/RealRoam.jsx"));
const SurfaceStudio = lazy(() => import("./diy/SurfaceStudio.jsx"));
const DiyStudio = lazy(() => import("./diy/DiyStudio.jsx"));
const GaussianStudio = lazy(() => import("./diy/gaussian/GaussianStudio.jsx"));
import WorkspaceHelp from "./components/WorkspaceHelp.jsx";
import ConnectionNotice from "./components/ConnectionNotice.jsx";
import BuildNotice from "./components/BuildNotice.jsx";
import { useCustomTextures } from "./materials/customTextures.js";
import { placedDesign } from "./diy/design.js";
import { api } from "./api.js";
import {
  readContext,
  writeContext,
  useUrlContext,
} from "./hooks/urlContext.js";

const surfaceTitles = {
  diy: "DIY 创作",
  effects: "效果图 · 三维取景",
  library: "素材库",
  ai: "AI 接入 · 模型与连接",
  roam: "真实漫游 · 实验",
};

const creationRoute = /^new-(model|roam)(?:\/([a-f0-9]{32}))?$/;

function surfaceFromHash() {
  const hash = location.hash.slice(1);
  return creationRoute.test(hash) ||
    Object.hasOwn(surfaceTitles, hash)
    ? hash
    : "workspace";
}

export default function App() {
  useCustomTextures();
  const projects = useProjects();
  const [helpOpen, setHelpOpen] = useState(false);
  const [surface, setSurface] = useState(surfaceFromHash);
  const interiorDraft = useInteriorDraft();
  const interiorView = interiorDraft.reference;
  const [interiorViewRequest, setInteriorViewRequest] = useState(null);
  const [diyAssetId, setDiyAssetId] = useState(() =>
    readContext("diyAsset") ? { id: readContext("diyAsset") } : null,
  );
  const [diyMode, setDiyMode] = useUrlContext(
    "diyMode",
    () => {
      try {
        return sessionStorage.getItem("diy-mode") || "furniture";
      } catch {
        return "furniture";
      }
    },
    surface === "diy",
  );
  useEffect(() => {
    try {
      sessionStorage.setItem("diy-mode", diyMode);
    } catch {}
  }, [diyMode]);
  const surfaceDiy = surface === "diy" && ["walls", "floor"].includes(diyMode);
  const furnitureDiy = surface === "diy" && diyMode === "furniture";
  // 首次进入家具设计后保留编辑器和撤销记录。
  const [furnitureVisited, setFurnitureVisited] = useState(false);
  useEffect(() => {
    if (furnitureDiy) setFurnitureVisited(true);
  }, [furnitureDiy]);
  const [placementRequest, setPlacementRequest] = useState(null);
  const [furnitureDestination, setFurnitureDestination] = useState(null);
  const [boundaryRequest, setBoundaryRequest] = useState(null);
  const [architectureContext, setArchitectureContext] = useState(null);
  const [materialRequest, setMaterialRequest] = useState(null);
  const [surfaceToApply, setSurfaceToApply] = useState(null);
  const [materialContext, setMaterialContext] = useState({ id: "", rooms: [] });
  const [roamBrief, setRoamBrief] = useState(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem("roam-layout-brief"));
      return saved?.projectId === readContext("roamEdit") ? saved : null;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    try {
      if (roamBrief)
        sessionStorage.setItem("roam-layout-brief", JSON.stringify(roamBrief));
      else sessionStorage.removeItem("roam-layout-brief");
    } catch {
      // 同一页面往返仍可使用内存中的风格与窗景。
    }
  }, [roamBrief]);
  const navigate = (next, { reviewId = null, layoutId = null } = {}) => {
    // 先创建目标页的历史记录，避免改写上一页的漫游编辑入口。
    location.hash = next;
    writeContext({ roamReview: reviewId, roamEdit: layoutId });
    if (surface === "roam") setRoamBrief(null);
    setSurface(next);
    setRailOpen(false);
  };
  useEffect(() => {
    const change = () => {
      const next = surfaceFromHash();
      setMoreOpen(false);
      setSurface(next);
      setRailOpen(false);
    };
    window.addEventListener("hashchange", change);
    window.addEventListener("popstate", change);
    return () => {
      window.removeEventListener("hashchange", change);
      window.removeEventListener("popstate", change);
    };
  }, []);
  const creation = creationRoute.exec(surface);
  const creating = !!creation;
  const creationMode = creation?.[1] || "model";
  const replacementId = creation?.[2];
  const replacementJob = replacementId && projects.jobs.find((job) => job.id === replacementId);
  useEffect(() => {
    const job = projects.job;
    if (
      surface === "workspace" &&
      job?.id === readContext("roamReview") &&
      ["queued", "running", "succeeded"].includes(job.status)
    )
      navigate("roam");
  }, [surface, projects.job?.id, projects.job?.status]);
  const [roamEditorRequest, setRoamEditorRequest] = useState(null);
  const [importedModel, setImportedModel] = useState(null);
  const [draft, setDraft] = useState(0);
  const [modeSwitchFile, setModeSwitchFile] = useState(null);
  // The newly mounted form reads this file once during draft restoration.
  useEffect(() => setModeSwitchFile(null), [surface]);
  const [railOpen, setRailOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const navigation = useRef(null);
  const moreToggle = useRef(null);
  const extraLinks = useRef(null);
  useEffect(() => {
    if (!moreOpen) return;
    function dismiss(event) {
      if (extraLinks.current?.contains(event.target) || moreToggle.current?.contains(event.target)) return;
      setMoreOpen(false);
    }
    function escape(event) {
      if (event.key === "Escape" && !document.querySelector("dialog[open]")) {
        event.preventDefault();
        setMoreOpen(false);
        moreToggle.current?.focus();
      }
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", escape, true);
    };
  }, [moreOpen]);
  const [headingHost, setHeadingHost] = useState(null);
  const creationHost = useRef(null);
  const taskMenu = useRef(null);

  const modelPicker = useRef(null);
  useEffect(() => {
    if (!railOpen) return;
    const close = (event) => {
      if (event.key === "Escape" && !document.querySelector("dialog[open]")) {
        event.preventDefault();
        setRailOpen(false);
        taskMenu.current?.focus();
      }
    };
    document.addEventListener("keydown", close, true);
    return () => document.removeEventListener("keydown", close, true);
  }, [railOpen]);
  useEffect(() => {
    if (creating) creationHost.current?.scrollTo({ top: 0 });
  }, [creating]);
  const select = (job, destination = "workspace") => {
    navigate(destination);
    projects.select(job);
    setRailOpen(false);
  };
  const editingRoamLayout = surface === "workspace" && !!projects.job &&
    readContext("roamEdit") === projects.job.id && projects.job.status === "succeeded";

  function openRoamLayout(target, roomId, brief) {
    navigate("workspace", { layoutId: target.id });
    if (target.id !== projects.selectedId) projects.select(target);
    writeContext({ tab: "edit", editorView: "scene", roamRoom: roomId, roamVersion: null });
    setRoamBrief({ projectId: target.id, ...brief });
  }

  const [roamLayoutPreview, setRoamLayoutPreview] = useState(null);

  useEffect(() => {
    if (roamLayoutPreview && (roamLayoutPreview.projectId !== projects.selectedId ||
        ["succeeded", "failed", "cancelled"].includes(projects.job?.status)))
      setRoamLayoutPreview(null);
  }, [roamLayoutPreview, projects.selectedId, projects.job?.status]);

  function returnFromRoamLayout(result, edit) {
    setRoamLayoutPreview(result && edit ? { projectId: result.id, ...edit } : null);
    const room = readContext("roamRoom");
    navigate("roam");
    if (result) projects.select(result);
    writeContext({ roamRoom: room, roamView: readContext("roamView") === "overview" ? "overview" : "white", roamVersion: null, tab: "design" });
    if (roamBrief?.projectId === projects.selectedId)
      setRoamBrief({ ...roamBrief, projectId: result?.id || projects.selectedId });
  }

  const sampleSelected = projects.selectedId === "sample";
  const projectAvailable = sampleSelected || !!projects.job;
  const overviewJob = projects.job?.result?.model_url
    ? projects.job
    : projects.jobs.find((job) => job.result?.model_url);
  const workspaceLabel = !sampleSelected
    ? "3D 设计"
    : importedModel
      ? "模型预览"
      : "示例空间";
  const mainLinks = [
    ["workspace", Box, workspaceLabel],
    ["roam", Compass, "真实漫游"],
    ["effects", Images, "效果图"],
  ];
  const moreLinks = [
    ["diy", PencilRuler, "DIY 创作"],
    ["library", Boxes, "素材库"],
    ["ai", Cable, "AI 接入"],
  ];
  const selectedNav = railOpen || (moreOpen && !moreLinks.some(([id]) => id === surface))
    ? null
    : surface;
  useEffect(() => {
    const nav = navigation.current;
    const revealSelection = () => {
      if (moreToggle.current.offsetWidth) return;
      if (moreOpen) setMoreOpen(false);
      if (nav.scrollHeight > nav.clientHeight) {
        nav.querySelector("button.active")?.scrollIntoView({ block: "nearest" });
      }
    };
    revealSelection();
    window.addEventListener("resize", revealSelection);
    return () => window.removeEventListener("resize", revealSelection);
  }, [selectedNav, moreOpen]);
  const renderLink = ([id, Icon, label]) => (
    <button
      key={id}
      data-surface={id}
      aria-label={`打开${label}`}
      className={selectedNav === id ? "active" : ""}
      aria-current={surface === id ? "page" : undefined}
      onClick={() => {
        setMoreOpen(false);
        navigate(id);
      }}
    >
      <Icon size={21} aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
  const aiReady = projects.health?.ai?.provider === "deepseek"
    ? projects.health.ai.deepseek_configured
    : projects.health?.codex?.connected;
  const sampleActive =
    surface === "workspace" && sampleSelected && !importedModel;
  useEffect(() => {
    if (!sampleSelected) setImportedModel(null);
  }, [sampleSelected]);
  useEffect(
    () => () => {
      if (importedModel) URL.revokeObjectURL(importedModel.url);
    },
    [importedModel],
  );
  const openSample = () => {
    setImportedModel(null);
    if (sampleSelected) navigate("workspace");
    else select(null);
    taskMenu.current?.focus();
  };
  const chooseInteriorView = () => {
    const sourceId = interiorView?.projectId;
    const source = projects.jobs.find(
      (job) => job.id === sourceId && job.status === "succeeded",
    );
    const job =
      sourceId === "sample"
        ? null
        : source ||
          (projects.job?.status === "succeeded" ? projects.job : null);
    const projectId = job?.id || "sample";
    if (projects.selectedId === projectId) navigate("workspace");
    else select(job);
    setInteriorViewRequest({
      projectId,
      room: projectId === sourceId ? interiorView.room : null,
    });
  };
  const newFloorPlan = (mode = "model", replacement = null) => {
    navigate(replacement ? `new-${mode}/${replacement.id}` : `new-${mode}`);
  };
  return (
    <main className="factory result-first studio-shell">
      <BuildNotice />
      <ConnectionNotice
        serviceError={projects.error}
        onRetry={projects.recheck}
      />
      <input
        ref={modelPicker}
        type="file"
        accept=".glb"
        aria-label="导入三维模型"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) {
            select(null);
            setImportedModel({
              name: file.name,
              url: URL.createObjectURL(file),
            });
          }
        }}
      />
      <header className="factory-header">
        <a
          className="factory-brand"
          aria-label="造个家 LayoutSculpt · 返回示例空间"
          href="#"
          onClick={(e) => {
            e.preventDefault();
            openSample();
          }}
        >
          <img className="brand-symbol" src="/favicon.svg" alt="" />
          <strong>
            造个家<span>LayoutSculpt</span>
          </strong>
        </a>
        <div className="project-heading-host" ref={setHeadingHost}>
          {surface !== "roam" && surfaceTitles[surface] && (
            <strong>{surfaceTitles[surface]}</strong>
          )}
        </div>
        <div className="header-meta">
          <button
            className={`connection ${projects.health ? "online" : ""}`}
            data-ready={!!aiReady}
            title="查看 AI 连接与配置"
            onClick={() => navigate("ai")}
          >
            <i />
            {projects.health
              ? projects.health.ai?.provider === "deepseek"
                ? aiReady
                  ? "工作台在线 · DeepSeek 已配置"
                  : "工作台在线 · DeepSeek 待配置"
                : aiReady
                  ? "工作台在线 · Codex 已连接"
                  : "工作台在线 · Codex 待连接"
              : projects.error
                ? "工作台未连接"
                : "正在连接工作台"}
          </button>
        </div>
      </header>
      {helpOpen && <WorkspaceHelp onClose={() => setHelpOpen(false)} />}
      {furnitureDestination && (
        <Modal
          title="把家具放进哪个家？"
          onClose={() => setFurnitureDestination(null)}
        >
          <p>家具已保存到素材库。选择一个方案，再到画布上决定摆放位置。</p>
          <ProjectTargetSelect
            jobs={projects.jobs}
            value={furnitureDestination.targetId}
            label="家具放入目标户型"
            currentId={projects.job?.id || ""}
            onChange={(targetId) =>
              setFurnitureDestination((v) => ({ ...v, targetId }))
            }
          />
          <div className="dialog-actions">
            <button
              className="secondary-button"
              onClick={() => setFurnitureDestination(null)}
            >
              暂不放入
            </button>
            <button
              className="primary-button"
              disabled={
                !projects.jobs.some(
                  (j) =>
                    j.id === furnitureDestination.targetId &&
                    j.status === "succeeded",
                )
              }
              onClick={() => {
                const job = projects.jobs.find(
                  (j) =>
                    j.id === furnitureDestination.targetId &&
                    j.status === "succeeded",
                );
                if (!job) return;
                setPlacementRequest({
                  id: crypto.randomUUID(),
                  jobId: job.id,
                  template: placedDesign(
                    furnitureDestination.design,
                    { x: 0, y: 0 },
                    "pending",
                  ),
                });
                setFurnitureDestination(null);
                select(job);
              }}
            >
              去选择摆放位置
            </button>
          </div>
        </Modal>
      )}
      {surfaceToApply && (
        <ApplySurfaceDialog
          {...surfaceToApply}
          jobs={projects.jobs}
          currentDraft={architectureContext}
          currentId={
            projects.job?.status === "succeeded" ? projects.job.id : ""
          }
          onClose={() => setSurfaceToApply(null)}
          onApply={(request) => {
            const job = projects.jobs.find(
              (j) => j.id === request.jobId && j.status === "succeeded",
            );
            if (!job) return;
            setMaterialRequest({ ...request, id: crypto.randomUUID() });
            setSurfaceToApply(null);
            select(job);
          }}
        />
      )}
      <div className="factory-body">
        <nav ref={navigation} className="navigation-strip" aria-label="项目导航">
          <button
            className={railOpen ? "active" : ""}
            ref={taskMenu}
            aria-label="我的方案"
            aria-expanded={railOpen}
            aria-controls="task-drawer"
            onClick={() => setRailOpen(!railOpen)}
          >
            <FolderOpen size={21} aria-hidden="true" />
            <span>我的方案</span>
          </button>
          <button
            aria-label="新建方案"
            className={creating && selectedNav ? "new-project active" : "new-project"}
            aria-current={creating ? "page" : undefined}
            onClick={() =>
              newFloorPlan(
                surface === "roam" || creationMode === "roam"
                  ? "roam"
                  : "model",
              )
            }
          >
            <Plus size={22} aria-hidden="true" />
            <span>新建方案</span>
          </button>
          <span className="nav-divider" aria-hidden="true" />
          {mainLinks.map(renderLink)}
          <button
            ref={moreToggle}
            className="nav-more"
            aria-label="更多导航"
            aria-expanded={moreOpen}
            aria-controls="extra-navigation"
            onClick={() => {
              setRailOpen(false);
              setMoreOpen(!moreOpen);
            }}
          >
            <Ellipsis size={21} aria-hidden="true" />
            <span>更多</span>
          </button>
          <div
            id="extra-navigation"
            className="nav-extra"
            ref={extraLinks}
            data-open={moreOpen}
          >
            {moreLinks.map(renderLink)}
            <button
              aria-label="使用帮助"
              onClick={() => {
                setMoreOpen(false);
                setHelpOpen(true);
              }}
            >
              <CircleHelp size={21} aria-hidden="true" />
              <span>帮助</span>
            </button>
          </div>
        </nav>
        {railOpen && (
          <button
            className="rail-backdrop"
            aria-label="收起任务栏"
            tabIndex={-1}
            onClick={() => {
              setRailOpen(false);
              taskMenu.current?.focus();
            }}
          />
        )}
        <TaskRail
          projects={projects}
          creating={creating}
          open={railOpen}
          onClose={() => {
            setRailOpen(false);
            taskMenu.current?.focus();
          }}
          onSelect={(job) => {
            const mode = job.options?.creation_mode;
            const openRoam = mode
              ? mode === "roam"
              : surface === "roam" || creationMode === "roam";
            select(job, openRoam ? "roam" : "workspace");
          }}
          sampleActive={sampleActive}
          onOpenSample={openSample}
        />
        <section
          inert={railOpen}
          className={`factory-workspace ${surface !== "workspace" ? "creation-workspace" : ""}`}
        >
          <InteriorImageWorkspace
            active={surface === "effects"}
            reference={interiorView}
            draft={interiorDraft}
            offline={!projects.health && !!projects.error}
            onChooseView={chooseInteriorView}
            onConnections={() => navigate("ai")}
          />
          {surface === "ai" && (
            <ProgressBoundary label="正在打开 AI 接入…">
              <AiConnections />
            </ProgressBoundary>
          )}
          {surface === "roam" && projectAvailable && (
            <ProgressBoundary label="正在打开真实漫游…">
              <RealRoam
                key={projects.selectedId}
                projectId={projects.selectedId}
                headingHost={headingHost}
                job={projects.job}
                projects={projects}
                onProject={() => navigate("workspace")}
                onEditLayout={openRoamLayout}
                layoutPreview={roamLayoutPreview?.projectId === projects.selectedId ? roamLayoutPreview : null}
                initialBrief={roamBrief?.projectId === projects.selectedId ? roamBrief : null}
                onEditStructure={() => {
                  setRoamEditorRequest({ id: projects.selectedId });
                  navigate("workspace", { reviewId: projects.selectedId });
                }}
              />
            </ProgressBoundary>
          )}
          {(surface === "diy" || furnitureVisited) && (
            <div className="diy-workspace-layout" hidden={surface !== "diy"}>
              <WorkspaceSidebar
                label="DIY 创作侧栏"
                className="diy-mode-sidebar"
              >
                <nav aria-label="DIY 设计类型">
                  {[
                    ["furniture", "家具 DIY", Armchair],
                    ["walls", "墙面 DIY", Layers],
                    ["floor", "地板 DIY", Grid2X2],
                    ["gaussian", "高斯溅射 DIY", Scan],
                  ].map(([id, title, Icon]) => (
                    <button
                      type="button"
                      key={id}
                      aria-current={diyMode === id ? "true" : undefined}
                      onClick={() => setDiyMode(id)}
                    >
                      <Icon size={16} aria-hidden="true" />
                      <span>{title}</span>
                    </button>
                  ))}
                </nav>
              </WorkspaceSidebar>
              <div className="diy-workspace-body">
                {surface === "diy" && diyMode === "gaussian" && (
                  <ProgressBoundary label="正在打开高斯家具工作台…">
                    <GaussianStudio
                      onLibrary={(name) => {
                        writeContext({
                          assetType: "models",
                          librarySource: "imported",
                          q: name,
                          libraryAsset: null,
                          category: "all",
                          family: "all",
                          furnitureStyle: "all",
                        });
                        navigate("library");
                      }}
                    />
                  </ProgressBoundary>
                )}
                {surfaceDiy && (
                  <ProgressBoundary label="正在打开材质设计…">
                    <SurfaceStudio
                      key={diyMode}
                      category={diyMode}
                      onApply={(material) =>
                        setSurfaceToApply({ material, category: diyMode })
                      }
                      onLibrary={() => {
                        writeContext({
                          assetType: "materials",
                          materialCategory: diyMode,
                        });
                        navigate("library");
                      }}
                    />
                  </ProgressBoundary>
                )}
                {(furnitureDiy || furnitureVisited) && (
                  <div className="studio-page-host" hidden={!furnitureDiy}>
                    <ProgressBoundary label="正在打开家具设计…">
                      <DiyStudio
                        active={furnitureDiy}
                        openAssetRequest={diyAssetId}
                        saveBeforeUse
                        closeAfterUse={false}
                        useLabel="保存并选择放置位置"
                        onLibrary={(assetId) => {
                          try {
                            sessionStorage.setItem(
                              "library-context:page",
                              JSON.stringify({
                                assetType: "models",
                                source: "diy",
                                query: "",
                                selectedId: `diy:${assetId}`,
                                category: "all",
                                family: "all",
                                style: "all",
                              }),
                            );
                          } catch {
                            /* URL 仍指向 DIY 素材。 */
                          }
                          writeContext({
                            assetType: "models",
                            librarySource: "diy",
                            category: "all",
                            family: "all",
                            furnitureStyle: "all",
                            libraryAsset: `diy:${assetId}`,
                            q: null,
                          });
                          navigate("library");
                        }}
                        onUse={async (design) =>
                          setFurnitureDestination({
                            design,
                            targetId:
                              projects.job?.status === "succeeded"
                                ? projects.job.id
                                : "",
                          })
                        }
                        onClose={() => navigate("workspace")}
                      />
                    </ProgressBoundary>
                  </div>
                )}
              </div>
            </div>
          )}
          {surface === "library" && (
            <ProgressBoundary label="正在打开素材库…">
              <AssetLibrary
                architectureJob={projects.job}
                onSelectArchitectureProject={(id) => {
                  const job = projects.jobs.find((j) => j.id === id);
                  if (job) projects.select(job);
                }}
                architectureDocument={
                  architectureContext &&
                  architectureContext.jobId === projects.job?.id
                    ? architectureContext.document
                    : null
                }
                selectedWallId={
                  architectureContext &&
                  architectureContext.jobId === projects.job?.id
                    ? architectureContext.wallId
                    : ""
                }
                onApplyBoundary={
                  projects.job &&
                  ["succeeded", "awaiting_review"].includes(projects.job.status)
                    ? (request) => {
                        setBoundaryRequest({
                          ...request,
                          id: crypto.randomUUID(),
                          jobId: projects.job.id,
                        });
                        navigate("workspace");
                      }
                    : null
                }
                materialRooms={
                  materialContext.id === (projects.job?.id || "sample")
                    ? materialContext.rooms
                    : []
                }
                materialTargetName={projects.job?.name || "林间光庭 · 示例空间"}
                onApplyMaterial={
                  !projects.job || projects.job.status === "succeeded"
                    ? (request) => {
                        setMaterialRequest({
                          ...request,
                          id: crypto.randomUUID(),
                          jobId: projects.job?.id || "sample",
                        });
                        navigate("workspace");
                      }
                    : null
                }
                jobs={projects.jobs}
                currentJobId={
                  projects.job?.status === "succeeded" ? projects.job.id : ""
                }
                onPlace={(template, jobId) => {
                  const job = projects.jobs.find(
                    (j) => j.id === jobId && j.status === "succeeded",
                  );
                  if (!job) throw Error("请先选择已完成的目标方案。");
                  setPlacementRequest({
                    id: crypto.randomUUID(),
                    jobId,
                    template,
                  });
                  select(job);
                }}
                onEditDiy={(id) => {
                  setDiyAssetId({ id });
                  setDiyMode("furniture");
                  navigate("diy");
                }}
                onOpenJob={async (id) => {
                  const job =
                    projects.jobs.find((j) => j.id === id) ||
                    (await api(`/jobs/${id}`));
                  select(job);
                }}
                onCreate={(mode) => {
                  setDiyMode(
                    ["walls", "floor"].includes(mode) ? mode : "furniture",
                  );
                  navigate("diy");
                }}
              />
            </ProgressBoundary>
          )}
          {creating && (
            <div ref={creationHost} className="creation-shell">
              {replacementId && !replacementJob ? (
                <div className="empty-state">
                  <p role="status">
                    {projects.loading
                      ? "正在读取原任务…"
                      : "暂时无法读取原任务。"}
                  </p>
                  <button
                    className="secondary-button"
                    onClick={() => newFloorPlan(creationMode)}
                  >
                    打开新建草稿
                  </button>
                </div>
              ) : (
                <GenerationForm
                  key={`${draft}:${surface}`}
                  replacementJob={replacementJob}
                  mode={creationMode}
                  initialFile={modeSwitchFile}
                  overviewName={overviewJob?.name}
                  onOpenOverview={() => {
                    select(overviewJob, "roam");
                    writeContext({ roamView: "overview" });
                  }}
                  onModeChange={(mode, file) => {
                    if (mode === creationMode) return;
                    setModeSwitchFile(file);
                    navigate(mode === "roam" ? "new-roam" : "new-model");
                  }}
                  onImportModel={() => modelPicker.current.click()}
                  projects={projects}
                  onCancel={() =>
                    creationMode === "roam"
                      ? navigate("roam")
                      : navigate("workspace")
                  }
                  onCreated={(job) => {
                    select(job, creationMode === "roam" ? "roam" : "workspace");
                    setDraft((value) => value + 1);
                  }}
                />
              )}
            </div>
          )}
          {projectAvailable ? (
            <TaskWorkspace
              key={projects.job?.id || "sample"}
              active={!creating && surface === "workspace"}
              reviewEditorRequest={
                roamEditorRequest?.id === projects.job?.id
                  ? roamEditorRequest
                  : null
              }
              onReturnFromLayout={editingRoamLayout ? returnFromRoamLayout : null}
              onReturnToRoamReview={
                projects.job?.id &&
                readContext("roamReview") === projects.job.id
                  ? () => navigate("roam")
                  : null
              }
              diyMode={null}
              onDiyModeChange={setDiyMode}
              onExitDiy={() => navigate("workspace")}
              job={projects.job}
              headingHost={headingHost}
              projects={projects}
              imported={sampleSelected ? importedModel : null}
              onImportModel={() => modelPicker.current.click()}
              onClearImport={() => setImportedModel(null)}
              onConnections={() => navigate("ai")}
              onInteriorView={(view) => {
                interiorDraft.choose(view);
                navigate("effects");
              }}
              interiorViewRequest={
                interiorViewRequest?.projectId ===
                (projects.job?.id || "sample")
                  ? interiorViewRequest
                  : null
              }
              onInteriorViewRequestConsumed={() => setInteriorViewRequest(null)}
              placementRequest={
                placementRequest?.jobId === projects.job?.id
                  ? placementRequest
                  : null
              }
              onPlacementConsumed={() => setPlacementRequest(null)}
              boundaryRequest={
                boundaryRequest?.jobId === projects.job?.id
                  ? boundaryRequest
                  : null
              }
              onBoundaryConsumed={() => setBoundaryRequest(null)}
              onArchitectureContext={setArchitectureContext}
              materialRequest={
                materialRequest?.jobId === (projects.job?.id || "sample")
                  ? materialRequest
                  : null
              }
              onMaterialConsumed={() => setMaterialRequest(null)}
              onMaterialContext={setMaterialContext}
              onCreate={(source) => {
                const rejected =
                  source?.result?.failure?.code === "input_image_rejected";
                newFloorPlan(
                  rejected && source.options?.creation_mode === "roam"
                    ? "roam"
                    : "model",
                  rejected ? source : null,
                );
              }}
            />
          ) : (surface === "workspace" || surface === "roam") && (
            <div className="empty-state" role="status">
              <Boxes size={38} />
              <h2>{projects.detailError || "正在读取方案…"}</h2>
              {projects.detailError && (
                <>
                  <button className="primary-button" onClick={projects.retryDetail}>
                    重新读取方案
                  </button>
                  <button className="secondary-button" onClick={() => setRailOpen(true)}>
                    从我的方案中选择
                  </button>
                </>
              )}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

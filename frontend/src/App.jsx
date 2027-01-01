import { localError } from "./apiErrors.js";
import { useTranslation } from "react-i18next";
import LanguageSwitch from "./i18n/LanguageSwitch.jsx";
import ApplySurfaceDialog from "./diy/ApplySurfaceDialog.jsx";
import ProjectTargetSelect from "./library/ProjectTargetSelect.jsx";
import ProgressBoundary from "./components/ProgressBoundary.jsx";
import { lazy, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Armchair, Boxes, Grid2X2, Layers, Scan } from "lucide-react";
import { taskMode } from "./projects.js";
import { useRoamLayout } from "./hooks/useRoamLayout.js";
import { useProjects } from "./hooks/useProjects.js";
import WorkspaceNavigation from "./components/WorkspaceNavigation.jsx";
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
import "./styles/settings-pages.css";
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
  diy: "shell.diy",
  effects: "shell.effectsHeading",
  library: "shell.library",
  ai: "shell.connectionsHeading",
  help: "shell.help",
  roam: "shell.roamHeading",
};

const creationRoute = /^new-(model|roam)(?:\/([a-f0-9]{32}))?$/;

function surfaceFromHash() {
  const hash = location.hash.slice(1);
  return creationRoute.test(hash) || Object.hasOwn(surfaceTitles, hash)
    ? hash
    : "workspace";
}

export default function App() {
  const { t, i18n } = useTranslation();
  useCustomTextures();
  const projects = useProjects();
  const [surface, setSurface] = useState(surfaceFromHash);
  const workspace = useRef(null);
  useLayoutEffect(() => {
    if (surface === "help" || surface === "ai") workspace.current.scrollTop = 0;
  }, [surface]);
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
  const navigate = (next, { reviewId = null, layoutId = null } = {}) => {
    // 先创建目标页的历史记录，避免改写上一页的漫游编辑入口。
    location.hash = next;
    writeContext({ roamReview: reviewId, roamEdit: layoutId });
    setSurface(next);
    setRailOpen(false);
  };
  useEffect(() => {
    const change = () => {
      const next = surfaceFromHash();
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
  const replacementJob =
    replacementId && projects.jobs.find((job) => job.id === replacementId);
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
  const [headingHost, setHeadingHost] = useState(null);
  const creationHost = useRef(null);
  const taskMenu = useRef(null);

  const modelPicker = useRef(null);
  useEffect(() => {
    if (creating) creationHost.current?.scrollTo({ top: 0 });
  }, [creating]);
  const select = (job, destination = "workspace") => {
    navigate(destination);
    projects.select(job);
  };
  const roam = useRoamLayout(projects, surface, navigate);

  const sampleSelected = projects.selectedId === "sample";
  const projectAvailable = sampleSelected || !!projects.job;
  const overviewJob = projects.job?.result?.model_url
    ? projects.job
    : projects.jobs.find((job) => job.result?.model_url);
  const workspaceLabel = !sampleSelected
    ? t("shell.design")
    : importedModel
      ? t("shell.preview")
      : t("shell.sample");
  const aiReady =
    projects.health?.ai?.provider === "deepseek"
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
        aria-label={t("shell.import")}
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
          aria-label={t("shell.home")}
          href="#"
          onClick={(e) => {
            e.preventDefault();
            openSample();
          }}
        >
          <img className="brand-symbol" src="/favicon.svg" alt="" />
          <strong>
            {i18n.language === "zh" ? (
              <>
                造个家<span>LayoutSculpt</span>
              </>
            ) : (
              "LayoutSculpt"
            )}
          </strong>
        </a>
        <div className="project-heading-host" ref={setHeadingHost}>
          {surface !== "roam" && surfaceTitles[surface] && (
            <strong>{t(surfaceTitles[surface])}</strong>
          )}
        </div>
        <LanguageSwitch />
        <div className="header-meta">
          <button
            className={`connection ${projects.health ? "online" : ""}`}
            data-ready={!!aiReady}
            title={t("shell.connectionStatus")}
            onClick={() => navigate("ai")}
          >
            <i />
            {projects.health
              ? projects.health.ai?.provider === "deepseek"
                ? aiReady
                  ? t("shell.deepseekReady")
                  : t("shell.deepseekSetup")
                : aiReady
                  ? t("shell.codexReady")
                  : t("shell.codexSetup")
              : projects.error
                ? t("shell.offline")
                : t("shell.connecting")}
          </button>
        </div>
      </header>
      {furnitureDestination && (
        <Modal
          title={t("shell.destination")}
          onClose={() => setFurnitureDestination(null)}
        >
          <p>{t("shell.destinationHint")}</p>
          <ProjectTargetSelect
            jobs={projects.jobs}
            value={furnitureDestination.targetId}
            label={t("shell.target")}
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
              {t("shell.later")}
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
              {t("shell.choosePosition")}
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
        <WorkspaceNavigation
          projects={projects}
          surface={surface}
          workspaceLabel={workspaceLabel}
          creating={creating}
          creationMode={creationMode}
          railOpen={railOpen}
          setRailOpen={setRailOpen}
          taskMenu={taskMenu}
          navigate={navigate}
          select={select}
          newFloorPlan={newFloorPlan}
          sampleActive={sampleActive}
          onOpenSample={openSample}
        />
        <section
          ref={workspace}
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
          {surface === "help" && <WorkspaceHelp />}
          {surface === "ai" && (
            <ProgressBoundary label={t("shell.openingAI")}>
              <AiConnections
                lastLensStatus={
                  projects.events.findLast((event) => event.layoutlens)
                    ?.layoutlens
                }
              />
            </ProgressBoundary>
          )}
          {surface === "roam" && projectAvailable && (
            <ProgressBoundary label={t("shell.openingRoam")}>
              <RealRoam
                key={projects.selectedId}
                projectId={projects.selectedId}
                headingHost={headingHost}
                job={projects.job}
                projects={projects}
                onProject={() => navigate("workspace")}
                onEditLayout={roam.open}
                layoutPreview={roam.preview}
                initialBrief={roam.brief}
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
                label={t("shell.diySidebar")}
                className="diy-mode-sidebar"
              >
                <nav aria-label={t("shell.diyTypes")}>
                  {[
                    ["furniture", t("shell.furniture"), Armchair],
                    ["walls", t("shell.walls"), Layers],
                    ["floor", t("shell.floor"), Grid2X2],
                    ["gaussian", t("shell.gaussian"), Scan],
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
                  <ProgressBoundary label={t("shell.openingGaussian")}>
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
                  <ProgressBoundary label={t("shell.openingMaterial")}>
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
                    <ProgressBoundary label={t("shell.openingFurniture")}>
                      <DiyStudio
                        active={furnitureDiy}
                        openAssetRequest={diyAssetId}
                        saveBeforeUse
                        closeAfterUse={false}
                        useLabel={t("shell.saveAndPlace")}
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
            <ProgressBoundary label={t("shell.openingLibrary")}>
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
                materialTargetName={projects.job?.name || t("shell.sampleName")}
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
                  if (!job) throw localError("shell.chooseCompleted");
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
                      ? t("shell.readingTask")
                      : t("shell.unavailable")}
                  </p>
                  <button
                    className="secondary-button"
                    onClick={() => newFloorPlan(creationMode)}
                  >
                    {t("shell.draft")}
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
              onReturnFromLayout={roam.onReturn}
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
                  rejected && taskMode(source) === "roam" ? "roam" : "model",
                  rejected ? source : null,
                );
              }}
            />
          ) : (
            (surface === "workspace" || surface === "roam") && (
              <div className="empty-state" role="status">
                <Boxes size={38} />
                <h2>{projects.detailError || t("shell.loading")}</h2>
                {projects.detailError && (
                  <>
                    <button
                      className="primary-button"
                      onClick={projects.retryDetail}
                    >
                      {t("shell.reload")}
                    </button>
                    <button
                      className="secondary-button"
                      onClick={() => setRailOpen(true)}
                    >
                      {t("shell.chooseProject")}
                    </button>
                  </>
                )}
              </div>
            )
          )}
        </section>
      </div>
    </main>
  );
}

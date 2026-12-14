import { DimensionStatus } from "./DimensionCalibration.jsx";
import LightFields from "./LightFields.jsx";
import FurnitureFields from "./FurnitureFields.jsx";
import WallFields from "./WallFields.jsx";
import RoomFields from "./RoomFields.jsx";
import OpeningFields from "./OpeningFields.jsx";
import { initialPlacement } from "../library/initialPlacement.js";
import { applySurface } from "./applySurface.js";
import { useEditorValidation } from "./useEditorValidation.js";
import PresentationLayers from "./PresentationLayers.jsx";
import { followAttachments } from "./attachments.js";
import { placementInspector } from "./placementFeedback.js";
import { MyFurniture } from "./FurnitureSizing.jsx";
import FurnitureAiEdit from "./FurnitureAiEdit.jsx";
import { nextDesignName } from "../library/projectTargets.js";
import ProgressBoundary, {
  useBoundaryLoad,
} from "../components/ProgressBoundary.jsx";
import OperationStatus from "../components/OperationStatus.jsx";
import { useProgressGate } from "../components/useProgressGate.js";
import EditorSaveBar from "./EditorSaveBar.jsx";
import { editorReturnAction } from "./saveStatus.js";
import "./editorWorkspace.css";
import "./editorPolish.css";
import { lazy, useEffect, useMemo, useRef, useState } from "react";
import {
  Armchair,
  Lightbulb,
  SquareDashed,
  BrickWall,
  DoorOpen,
  Route,
  Undo2,
  Redo2,
  RotateCcw,
  RotateCw,
  Trash2,
  Plus,
  Minus,
  Focus,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowDown,
  MousePointer2,
  Columns2,
  Check,
  AlertTriangle,
  Copy,
  Hand,
  Sparkles,
  Box,
  LockKeyhole,
  UnlockKeyhole,
} from "lucide-react";
import { wallSides, snapFurniture } from "./designTools.js";
import { batchFurniture } from "./batch.js";
import LivePreview from "./LivePreview.jsx";
import {
  applyOpeningHeightFix,
  preparePreviewDocument,
} from "./previewDocument.js";
import { objectFocusBounds } from "./objectFocus.js";
import { planOrigin } from "./liveModel.js";
import SceneStructureForm from "./SceneStructureForm.jsx";
import { applySceneEdit } from "./sceneEdits.js";
import { lockedChange } from "./objectIdentity.js";
import LocalReview from "./LocalReview.jsx";
import {
  readContext,
  writeContext,
  useUrlContext,
} from "../hooks/urlContext.js";
import { LiveParameterContext } from "./LiveParameterContext.js";
import FloorRoomTarget from "./FloorRoomTarget.jsx";
import NumberField from "./NumberField.jsx";
import { boundaryNames } from "./balcony.js";
const DiyStudio = lazy(() => import("../diy/DiyStudio.jsx"));
const SurfaceStudio = lazy(() => import("../diy/SurfaceStudio.jsx"));
import AssetLibrary from "../library/AssetLibrary.jsx";
import { isWallMounted } from "../library/wallPlacement.js";
import {
  applyArchitecture,
  architectureSelection,
  openingReference,
} from "../library/architectureCatalog.js";
import ArchitecturePicker from "./ArchitecturePicker.jsx";
import ArchitecturePlacementBar from "./ArchitecturePlacementBar.jsx";
import {
  architecturePlacementAt,
  commitArchitecturePlacement,
} from "./architecturePlacement.js";
import { placementPreset } from "./architecturePlacement.js";
import {
  placeLibraryFurniture,
  validateFurnitureTemplate,
  furniturePlacementAt,
  commitFurniturePlacement,
} from "../library/placement.js";
import { updatePlacedDesign, placedDesign } from "../diy/design.js";
import OpeningComposer from "./OpeningComposer.jsx";
import { validateOpening } from "./openingPlacement.js";
import { useEditDraft } from "./useEditDraft.js";
import { applySurfaceDraft, floorColor } from "../materials/assignments.js";
import { resolveMaterial } from "../materials/custom.js";
import { usePlanNavigation } from "./usePlanNavigation.js";
import { fitOutline } from "./autoOutline.js";
import {
  clone,
  normalizeRotation,
  rotateFurniture,
  rotationFromPointer,
  reconcileFurnitureRoom,
  round,
  bounds,
  center,
  polygonArea,
  wallLength,
  moveSelection,
  openingPoints,
  problems,
  furnitureNames,
  furnitureCorners,
  openingNames,
  lightNames,
  lightColors,
  toolFor,
  objectEntries,
  searchEntries,
  removeObject,
  simplePolygon,
  overlapArea,
  doorLeafSegments,
} from "./geometry.js";

const tools = [
  ["furniture", Armchair, "家具"],
  ["walls", BrickWall, "墙体"],
  ["rooms", SquareDashed, "地板 / 空间"],
  ["openings", DoorOpen, "门窗"],
  ["passages", Route, "通道"],
  ["lights", Lightbulb, "灯具"],
];
const floorColors = {
  default: "#e3d6b8",
  oak: "#dbc395",
  walnut: "#96785e",
  tile: "#e3e4dc",
  stone: "#b1bbbc",
};
function objects(doc, type) {
  return type === "furniture" ? doc.furniture.items : doc.layout[type];
}
function labelFor(item, type, index, peers = []) {
  const duplicate =
    item.name && peers.filter((other) => other.name === item.name).length > 1;
  return type === "furniture"
    ? item.name
      ? `${item.name}${duplicate ? ` · #${index + 1}` : ""}`
      : `${furnitureNames[item.kind]} ${index + 1}`
    : type === "lights"
      ? item.name
      : type === "walls"
        ? `墙体 ${index + 1} · ${item.boundary_type && item.boundary_type !== "wall" ? boundaryNames[item.boundary_type] : item.exterior ? "外墙" : "隔墙"}`
        : type === "rooms"
          ? item.name
          : `${openingNames[item.kind]} ${index + 1}`;
}

export default function ManualEditor(props) {
  const [entry, setEntry] = useState({ loading: true, error: "" });
  const managed = useBoundaryLoad(
    entry.loading,
    "正在准备人工设计页面",
    entry.error,
  );
  return (
    <>
      <OperationStatus
        active={entry.loading && !managed}
        failed={!!entry.error}
        label="正在准备人工设计页面"
        successLabel="人工设计已就绪"
        className="route-load-status"
        delay={350}
      />
      <ManualEditorContent {...props} onEntry={setEntry} />
    </>
  );
}

function ManualEditorContent({
  onEntry,
  job,
  active: isActive,
  projects,
  onClose,
  onLayoutSaved,
  placementRequest,
  onPlacementConsumed,
  boundaryRequest,
  onBoundaryConsumed,
  onArchitectureContext,
  surfaceRequest,
  onSurfaceConsumed,
  floorRequest,
  onFloorConsumed,
  designMode = null,
  onDesignModeChange,
}) {
  const completion = useProgressGate();
  const activeNow = useRef(isActive);
  activeNow.current = isActive;
  const [sidebarTab, setSidebarTab] = useState("objects");
  const [showOverheadLights, setShowOverheadLights] = useState(false);
  const [stackedPanels, setStackedPanels] = useState(
    () => window.matchMedia("(max-width: 980px)").matches,
  );
  useEffect(() => {
    const media = window.matchMedia("(max-width: 980px)");
    const sync = () => setStackedPanels(media.matches);
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  const [focusCanvas, setFocusCanvas] = useState(
    () => window.matchMedia("(max-width: 600px)").matches,
  );
  const [focusRequest, setFocusRequest] = useState(null);
  const focusSerial = useRef(0);
  const [multi, setMulti] = useState([]);
  const [compareSource, setCompareSource] = useState(false);
  const [sourceLoadFailed, setSourceLoadFailed] = useState(false);
  const sourceUrl = job.source_url || `/api/jobs/${job.id}/artifacts/source.png`;

  const [editorView, setEditorView] = useUrlContext(
    "editorView",
    "plan",
    isActive,
  );
  const isScene = editorView === "scene";
  const [libraryOpen, setLibraryOpen] = useState(false);
  const consumedPlacement = useRef(null);
  const [placement, setPlacement] = useState(null);
  const [architecturePlacement, setArchitecturePlacement] = useState(null);
  useEffect(() => {
    if (!isActive) setArchitecturePlacement(null);
  }, [isActive]);
  const placementCommitted = useRef(false);
  const placementPointer = useRef(null);
  const rotationDrag = useRef(null);
  useEffect(() => {
    setPlacement(null);
  }, [editorView, isActive, job.id, designMode]);

  const [diyOpen, setDiyOpen] = useState(null);
  const [surfaceClipboard, setSurfaceClipboard] = useState(null);
  const reviewing = job.status === "awaiting_review";
  const draft = useEditDraft(job.id, reviewing);
  const locked = draft.document
    ? ["furniture", "walls", "rooms", "openings", "lights"].flatMap((type) =>
        objects(draft.document, type).flatMap((item, index) =>
          item.edit_locked ? [`${type}:${index}`] : [],
        ),
      )
    : [];
  const toggleLock = () =>
    draft.commit((next) => {
      const value = objects(next, selected.type)[selected.index];
      value.edit_locked = !value.edit_locked;
      return next;
    }, false);
  const consumedSurface = useRef(null);
  useEffect(() => {
    if (
      !isActive ||
      !surfaceRequest ||
      surfaceRequest.jobId !== job.id ||
      !draft.document ||
      draft.restoreConflict ||
      consumedSurface.current === surfaceRequest.id
    )
      return;
    consumedSurface.current = surfaceRequest.id;
    try {
      const result = applySurface(draft.document, surfaceRequest);
      draft.commit(result.document, false);
      setTool(result.selection.type);
      setSelected(result.selection);
      if (result.selection.type === "walls") setWallSide(surfaceRequest.side);
      setSidebarTab("objects");
      setError("");
    } catch (e) {
      setError(e.message);
    }
    onSurfaceConsumed?.();
  }, [
    surfaceRequest,
    draft.document,
    draft.restoreConflict,
    onSurfaceConsumed,
    isActive,
    job.id,
  ]);
  const consumedFloor = useRef(null);
  useEffect(() => {
    if (
      !floorRequest ||
      !draft.document ||
      consumedFloor.current === floorRequest.id
    )
      return;
    consumedFloor.current = floorRequest.id;
    draft.commit(
      applySurfaceDraft(
        draft.document,
        floorRequest.state,
        draft.base?.layout.rooms,
      ),
      false,
    );
    setTool(floorRequest.state.category === "walls" ? "walls" : "rooms");
    const index = draft.document.layout.rooms.findIndex(
      (r) => r.id === floorRequest.state.floorTarget,
    );
    setSelected({
      type: floorRequest.state.category === "walls" ? "walls" : "rooms",
      index: floorRequest.state.category === "walls" ? 0 : Math.max(0, index),
    });
    onFloorConsumed?.();
  }, [floorRequest, draft.document, onFloorConsumed]);
  const initialTool =
    designMode === "floor"
      ? "rooms"
      : designMode === "walls" || reviewing
        ? "walls"
        : "furniture";
  const [tool, setTool] = useState(initialTool),
    [selected, setSelected] = useState({
      type: initialTool,
      index: 0,
    });
  useEffect(() => {
    if (draft.document)
      onArchitectureContext?.({
        jobId: job.id,
        document: draft.document,
        wallId:
          selected?.type === "walls"
            ? draft.document.layout.walls[selected.index]?.id || ""
            : selected?.type === "openings"
              ? draft.document.layout.openings[selected.index]?.wall_id || ""
              : "",
      });
  }, [
    job.id,
    draft.document,
    selected?.type,
    selected?.index,
    onArchitectureContext,
  ]);
  useEffect(() => {
    if (tool !== "furniture") setPlacement(null);
  }, [tool]);
  const linkedObject = useRef(readContext("object"));
  useEffect(() => {
    if (!draft.document) return;
    if (linkedObject.current) {
      const [type, id] = linkedObject.current.split(":");
      linkedObject.current = "";
      if (
        ["rooms", "walls", "furniture", "openings", "lights"].includes(type)
      ) {
        const index = objects(draft.document, type).findIndex(
          (o) => (o.edit_id || o.id) === id,
        );
        if (index >= 0) {
          setSelected({ type, index });
          setTool(toolFor(type, objects(draft.document, type)[index]));
          return;
        }
      }
    }
    if (isActive) {
      const item =
        selected && objects(draft.document, selected.type)[selected.index];
      writeContext({
        object: item ? `${selected.type}:${item.edit_id || item.id}` : null,
      });
    }
  }, [draft.document, selected, isActive]);
  useEffect(() => {
    if (!designMode) return;
    const type = designMode === "walls" ? "walls" : "rooms";
    setTool(type);
    setSelected({ type, index: 0 });
    setDrawing(null);
    setPendingDelete(null);
    setOpeningKind(null);
    setOpeningPreview(null);
    setOpeningAnchor(null);
  }, [designMode]);
  const saveLock = useRef(false);
  const [preview, setPreview] = useState(null),
    [step, setStep] = useState(0.1);
  const [aiPreview, setAiPreview] = useState(null);
  const nameEdited = useRef(false);
  const nextVersion =
    Math.max(
      job.version || 1,
      ...(
        projects.groups?.find((g) => g.id === job.projectId)?.versions || []
      ).map((j) => j.version || 1),
    ) + 1;
  const suggestedName = nextDesignName(job.name, nextVersion);
  const [name, setName] = useState(suggestedName);
  useEffect(() => {
    if (!nameEdited.current) setName(suggestedName);
  }, [suggestedName]);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [furnitureKind, setFurnitureKind] = useState("chair");
  const [lightKind, setLightKind] = useState("bulb");
  const [wallSide, setWallSide] = useState("both");
  const [query, setQuery] = useState("");
  useEffect(() => {
    setQuery("");
    setMulti([]);
  }, [tool]);
  const [wallId, setWallId] = useState("");
  const [pickingWall, setPickingWall] = useState(false);
  const [openingKind, setOpeningKind] = useState(null);
  const [openingSequence, setOpeningSequence] = useState(0);
  const [openingPreview, setOpeningPreview] = useState(null);
  const [openingAnchor, setOpeningAnchor] = useState(null);
  const cancelOpening = () => {
    setOpeningKind(null);
    setOpeningPreview(null);
    setOpeningAnchor(null);
  };
  const [validationOpen, setValidationOpen] = useState(false);
  const [drawing, setDrawing] = useState(null),
    [pendingDelete, setPendingDelete] = useState(null);
  const [deleteFurniture, setDeleteFurniture] = useState(false),
    [splitAxis, setSplitAxis] = useState("x"),
    [splitAt, setSplitAt] = useState(0);
  useEffect(() => {
    setPendingDelete(null);
    setDeleteFurniture(false);
    if (draft.document && selected?.type === "rooms") {
      const room = draft.document.layout.rooms[selected.index];
      if (room) setSplitAt(round(center(room.polygon)[splitAxis]));
    }
  }, [selected?.type, selected?.index, splitAxis]);
  useEffect(() => {
    if (!isActive) {
      drag.current = null;
      sceneDrag.current = null;
      rotationDrag.current = null;
      setPreview(null);
    }
  }, [isActive]);
  useEffect(() => {
    drag.current = null;
    sceneDrag.current = null;
    rotationDrag.current = null;
    setPreview(null);
    setDrawing(null);
    setPendingDelete(null);
    setMulti([]);
    setPickingWall(false);
    setOpeningKind(null);
    setOpeningPreview(null);
    setError("");
  }, [editorView]);
  const svg = useRef(null),
    drag = useRef(null),
    sceneDrag = useRef(null),
    lastNavigationClick = useRef(false),
    root = useRef(null);
  const navigation = usePlanNavigation(
    svg,
    draft.document ? bounds(draft.document.layout) : null,
    isActive && !isScene,
    () => !drag.current,
  );
  const { zoom, focusPoint } = navigation;
  const document = useMemo(() => {
    if (!preview || !draft.document) return aiPreview || draft.document;
    try {
      return followAttachments(draft.document, preview);
    } catch {
      return draft.document;
    } // 无效联动由提交入口报告，不让预览崩溃。
  }, [preview, aiPreview, draft.document]);
  const inspectPlacement = useMemo(
    () => placementInspector(draft.document),
    [draft.document],
  );
  const movementFeedback = useMemo(
    () => (preview ? inspectPlacement(document, selected) : null),
    [document, preview, selected, inspectPlacement],
  );
  useEffect(() => {
    onEntry({ loading: !document && !draft.error, error: draft.error });
  }, [!!document, draft.error, onEntry]);
  const selectedObject =
    document && selected
      ? objects(document, selected.type)[selected.index]
      : null;
  const item =
    selectedObject && toolFor(selected.type, selectedObject) === tool
      ? selectedObject
      : null;
  const {
    issues,
    placementWarnings,
    serverCheck,
    hasFeedback,
    detailError,
    feedbackSuggestions,
    adviceCount,
  } = useEditorValidation({
    document: draft.document,
    base: draft.base,
    active: isActive,
    reviewing,
    error,
    storageError: draft.storageError,
  });
  const openingTool = ["openings", "passages"].includes(tool);
  const targetWallId = document?.layout.walls.some((wall) => wall.id === wallId)
    ? wallId
    : document?.layout.walls[0]?.id || "";
  useEffect(() => {
    setPickingWall(false);
  }, [tool]);
  useEffect(() => {
    if (!hasFeedback) setValidationOpen(false);
  }, [hasFeedback]);
  useEffect(() => {
    if (!isActive || !validationOpen) return;
    const close = (event) => {
      if (event.key === "Escape") setValidationOpen(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [isActive, validationOpen]);
  const select = (type, index, object) => {
    setArchitecturePlacement(null);
    setFocusRequest(null);
    setSidebarTab("objects");
    setPlacement(null);
    cancelOpening();
    if (type === "outline") {
      setTool("walls");
      setSelected(null);
      navigation.reset();
      return;
    }
    const value = object || objects(document, type)[index];
    setTool(toolFor(type, value));
    setSelected({ type, index });
    if (type === "walls" && value) setWallId(value.id);
    if (type === "openings" && value) setWallId(value.wall_id);
    setError("");
  };
  const locate = (type, index) => {
    const object = type === "outline" ? null : objects(document, type)?.[index];
    if (type !== "outline" && !object) {
      setError("该对象已不存在，请重新查看检查结果。");
      return;
    }
    select(type, index);
    setQuery("");
    setFocusCanvas(false);
    setValidationOpen(false);
    setMulti([]);
    const request = {
      type,
      index,
      id: object?.edit_id || object?.id,
      token: ++focusSerial.current,
    };
    setFocusRequest(request);
    if (!isScene && object) {
      const box = objectFocusBounds(document, request);
      if (box) {
        const origin = planOrigin(document),
          plan = bounds(document.layout);
        const spanX = box.max.x - box.min.x,
          spanY = box.max.z - box.min.z;
        navigation.focus(
          {
            x: (box.min.x + box.max.x) / 2 + origin.x,
            y: (box.min.z + box.max.z) / 2 + origin.y,
          },
          Math.max(
            1.2,
            Math.min(4, plan.width / (spanX * 2), plan.height / (spanY * 2)),
          ),
        );
      }
    }
  };
  useEffect(() => {
    if (!focusRequest || !isActive) return;
    const frame = requestAnimationFrame(() => {
      const panel = root.current?.querySelector(".edit-inspector");
      if (panel) panel.scrollTop = 0;
      const list = root.current?.querySelector(".edit-object-list");
      const selectedRow = list?.querySelector('[aria-pressed="true"]');
      if (selectedRow) {
        const rowBox = selectedRow.getBoundingClientRect(),
          listBox = list.getBoundingClientRect();
        list.scrollTop +=
          rowBox.top - listBox.top - (list.clientHeight - rowBox.height) / 2;
      }
      const dimension = panel?.querySelector(
        'input[aria-label*="高度"], input[aria-label*="宽度"]',
      );
      const group = dimension?.closest("details");
      if (group) group.open = true;
      panel?.focus({ preventScroll: true });
      const canvas = isScene
        ? root.current?.querySelector(".scene-editor-canvas")
        : svg.current;
      canvas?.scrollIntoView({ block: "nearest", behavior: "auto" });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusRequest, isActive, isScene]);
  const chooseOpeningWall = (id, point) => {
    setWallId(id);
    setSelected(null);
    setPickingWall(false);
    setError("");
    if (openingKind && point) {
      const wall = document.layout.walls.find((wall) => wall.id === id);
      const length = wallLength(wall);
      setOpeningAnchor({
        wallId: id,
        offset: length
          ? ((point.x - wall.start.x) * (wall.end.x - wall.start.x) +
              (point.y - wall.start.y) * (wall.end.y - wall.start.y)) /
            length
          : 0,
      });
    } else setOpeningAnchor(null);
  };
  const commitParameter = (next) => {
    if (busy || drawing || sceneDrag.current) return false;
    let fitted;
    try {
      fitted = followAttachments(
        draft.document,
        fitOutline(draft.document, next),
      );
    } catch (e) {
      setError(e.message);
      return e.message;
    }
    const previousIssues = new Set(
      problems(draft.document).map((p) => `${p.type}:${p.index}:${p.text}`),
    );
    const issue =
      isScene &&
      problems(fitted).find(
        (p) => !previousIssues.has(`${p.type}:${p.index}:${p.text}`),
      );
    const message = lockedChange(draft.document, fitted) || issue?.text;
    if (message) {
      setError(message);
      return message;
    }
    draft.commit(fitted);
    setError("");
    return true;
  };
  const patchFields = (fields) => {
    if (busy || !item || locked.includes(`${selected.type}:${selected.index}`))
      return false;
    const next = clone(draft.document);
    const target = objects(next, selected.type)[selected.index];
    Object.assign(target, fields);
    if (
      selected.type === "furniture" &&
      ["x", "y", "width", "depth"].some((key) => key in fields)
    )
      reconcileFurnitureRoom(next, target);
    return commitParameter(next);
  };
  const consumedBoundary = useRef(null);
  const replaceArchitecture = (presetId) => {
    if (!selected || !["walls", "openings"].includes(selected.type)) return;
    try {
      const previous = objects(document, selected.type)[selected.index];
      const wallId = selected.type === "walls" ? previous.id : previous.wall_id;
      const configuration = {
        preset_id: presetId,
        ...(selected.type === "openings"
          ? {
              opening_ref: openingReference(previous),
              offset: previous.offset,
              width: previous.width,
              height: previous.height,
              bottom: previous.bottom,
            }
          : {}),
      };
      const next = applyArchitecture(document, wallId, configuration);
      const outcome = commitParameter(next);
      if (outcome !== true)
        throw Error(
          typeof outcome === "string" ? outcome : "请先完成当前编辑。",
        );
      setSelected(architectureSelection(document, next, wallId, configuration));
      setError("");
    } catch (e) {
      setError(e.message);
    }
  };
  const beginArchitecturePlacement = (request) => {
    if (request.lightPreset)
      request = {
        ...request,
        configuration: { light_kind: request.lightPreset },
      };
    const preset = placementPreset(request.configuration);
    if (!preset) throw Error("请选择有效的建筑构件。");
    cancelOpening();
    setDrawing(null);
    setPlacement(null);
    setPendingDelete(null);
    setPreview(null);
    setSelected(null);
    setMulti([]);
    setError("");
    navigation.setPanMode(false);
    setTool(
      preset.light
        ? "lights"
        : preset.opening
          ? preset.opening.kind === "passage"
            ? "passages"
            : "openings"
          : "walls",
    );
    setArchitecturePlacement({
      configuration: clone(request.configuration),
      point: null,
      rotation: 0,
    });
    setSidebarTab("objects");
    if (request.view) setEditorView(request.view);
  };
  const activePreset = architecturePlacement
    ? placementPreset(architecturePlacement.configuration)
    : null;
  const architectureResult =
    architecturePlacement && draft.document
      ? architecturePlacementAt(
          draft.document,
          architecturePlacement.configuration,
          architecturePlacement.point,
          architecturePlacement.rotation,
        )
      : null;
  const moveArchitecturePlacement = (point) =>
    setArchitecturePlacement((current) =>
      current ? { ...current, point } : null,
    );
  const confirmArchitecturePlacement = (
    point = architecturePlacement?.point,
  ) => {
    if (!architecturePlacement || busy) return;
    try {
      const result = architecturePlacementAt(
        draft.document,
        architecturePlacement.configuration,
        point,
        architecturePlacement.rotation,
      );
      const placed = commitArchitecturePlacement(result);
      const committed = commitParameter(placed.document);
      if (committed !== true)
        throw Error(
          typeof committed === "string" ? committed : "请先完成当前编辑。",
        );
      setArchitecturePlacement(null);
      select(
        placed.selection.type,
        placed.selection.index,
        placed.document.layout[placed.selection.type][placed.selection.index],
      );
      setSidebarTab("objects");
      const object =
        placed.document.layout[placed.selection.type][placed.selection.index];
      setFocusRequest({
        ...placed.selection,
        id: object.edit_id || object.id,
        token: ++focusSerial.current,
      });
    } catch (e) {
      setError(e.message);
    }
  };
  useEffect(() => {
    if (
      !boundaryRequest ||
      !draft.document ||
      consumedBoundary.current === boundaryRequest.id
    )
      return;
    consumedBoundary.current = boundaryRequest.id;
    try {
      if (boundaryRequest.placement || boundaryRequest.lightPreset) {
        beginArchitecturePlacement(boundaryRequest);
        onBoundaryConsumed?.();
        return;
      }
      const next = applyArchitecture(
        draft.document,
        boundaryRequest.wallId,
        boundaryRequest.configuration,
      );
      const result = commitParameter(next);
      if (result !== true)
        throw Error(
          typeof result === "string"
            ? result
            : "当前有未完成的编辑，请完成后重新应用构件。",
        );
      const selection = architectureSelection(
        draft.document,
        next,
        boundaryRequest.wallId,
        boundaryRequest.configuration,
      );
      setTool(
        selection.type === "openings"
          ? next.layout.openings[selection.index].kind === "passage"
            ? "passages"
            : "openings"
          : "walls",
      );
      setSelected(selection);
      if (boundaryRequest.view) setEditorView(boundaryRequest.view);
    } catch (e) {
      setError(e.message);
    }
    onBoundaryConsumed?.();
  }, [boundaryRequest, draft.document]);
  const rotate = (angle) => {
    if (
      busy ||
      drawing ||
      !item ||
      selected.type !== "furniture" ||
      locked.includes(`${selected.type}:${selected.index}`)
    )
      return;
    return commitParameter(
      rotateFurniture(draft.document, selected.index, angle),
    );
  };
  const previewRotation = (angle) => {
    if (
      busy ||
      drawing ||
      placement ||
      sceneDrag.current ||
      !item ||
      selected?.type !== "furniture" ||
      item.edit_locked
    )
      return;
    rotationDrag.current ||= {
      document: draft.document,
      index: selected.index,
    };
    const gesture = rotationDrag.current;
    if (
      gesture.document !== draft.document ||
      gesture.index !== selected.index
    ) {
      rotationDrag.current = null;
      setPreview(null);
      return;
    }
    setPreview(rotateFurniture(gesture.document, gesture.index, angle));
  };
  const cancelRotation = () => {
    rotationDrag.current = null;
    setPreview(null);
  };
  const finishRotation = (angle) => {
    const gesture = rotationDrag.current;
    cancelRotation();
    if (
      !gesture ||
      gesture.document !== draft.document ||
      gesture.index !== selected?.index
    )
      return;
    if (
      normalizeRotation(angle) !==
      normalizeRotation(
        gesture.document.furniture.items[gesture.index].rotation,
      )
    )
      rotate(angle);
  };
  const move = (dx, dy) => {
    if (
      item &&
      !busy &&
      !drawing &&
      !locked.includes(`${selected.type}:${selected.index}`)
    )
      draft.commit(
        selected.type === "furniture" && multi.length > 1
          ? batchFurniture(
              draft.document,
              multi.filter((i) => !locked.includes(`furniture:${i}`)),
              "move",
              { x: dx, y: dy },
            )
          : moveSelection(draft.document, selected, dx, dy),
      );
  };
  const applyHistory = (redo) => {
    if (redo ? !draft.canRedo : !draft.canUndo) return;
    drag.current = null;
    sceneDrag.current = null;
    cancelRotation();
    setArchitecturePlacement(null);
    setPlacement(null);
    setDrawing(null);
    setPendingDelete(null);
    setPickingWall(false);
    cancelOpening();
    setMulti([]);
    setSelected(null);
    if (redo) draft.redo();
    else draft.undo();
  };
  useEffect(() => {
    if (!isActive || libraryOpen || diyOpen || busy || !draft.document) return;
    const keyboard = (event) => {
      if (
        event.defaultPrevented ||
        event.target.isContentEditable ||
        globalThis.document.querySelector("dialog[open], .factory-workspace[inert]") ||
        ["INPUT", "TEXTAREA", "SELECT"].includes(event.target.tagName)
      )
        return;
      if (placement) {
        if (event.key === "Escape") {
          event.preventDefault();
          setPlacement(null);
          return;
        }
        if (
          event.key.toLowerCase() === "r" &&
          !event.ctrlKey &&
          !event.metaKey &&
          !isWallMounted(placement.template)
        ) {
          event.preventDefault();
          setPlacement((p) => p && { ...p, rotation: (p.rotation + 90) % 360 });
          return;
        }
      }
      if (architecturePlacement) {
        if (event.key === "Escape") {
          event.preventDefault();
          setArchitecturePlacement(null);
          setError("");
          return;
        }
        if (
          event.key.toLowerCase() === "r" &&
          !event.ctrlKey &&
          !event.metaKey &&
          !activePreset?.light &&
          !activePreset?.opening
        ) {
          event.preventDefault();
          setArchitecturePlacement((p) => ({
            ...p,
            rotation: (p.rotation + 90) % 360,
          }));
          return;
        }
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        applyHistory(event.shiftKey);
      }
    };
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, [isActive, busy, draft, libraryOpen, diyOpen, placement, architecturePlacement]);
  const pointAt = (event) => {
    const matrix = svg.current.getScreenCTM();
    if (!matrix) return { x: 0, y: 0 };
    return new DOMPoint(event.clientX, event.clientY).matrixTransform(
      matrix.inverse(),
    );
  };
  const begin = (event, target, handle = null) => {
    if (busy || aiPreview || drawing || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.shiftKey && target.type === "furniture" && !handle) {
      setMulti((v) =>
        v.includes(target.index)
          ? v.filter((i) => i !== target.index)
          : [...v, target.index],
      );
      select(target.type, target.index);
      return;
    }
    if (locked.includes(`${target.type}:${target.index}`)) {
      select(target.type, target.index);
      return;
    }
    if (target.type === "furniture" && !multi.includes(target.index)) {
      const group = document.furniture.items[target.index].edit_group;
      setMulti(
        group
          ? document.furniture.items.flatMap((f, i) =>
              f.edit_group === group ? [i] : [],
            )
          : [target.index],
      );
    }
    lastNavigationClick.current = false;
    select(target.type, target.index);
    svg.current.focus();
    svg.current.setPointerCapture(event.pointerId);
    drag.current = {
      origin: pointAt(event),
      document: draft.document,
      target,
      handle,
      latest: null,
    };
  };
  const pointerMove = (event) => {
    if (architecturePlacement && !event.buttons) {
      moveArchitecturePlacement(pointAt(event));
      return;
    }
    if (placement && !event.buttons) {
      movePlacement(pointAt(event));
      return;
    }
    if (navigation.movePan(event)) return;
    if (!drag.current) return;
    const p = pointAt(event),
      start = drag.current.origin;
    const dx = round(Math.round((p.x - start.x) / step) * step),
      dy = round(Math.round((p.y - start.y) / step) * step);
    const current = drag.current;
    const next =
      current.target.type === "furniture" &&
      !current.handle &&
      multi.length > 1 &&
      multi.includes(current.target.index)
        ? batchFurniture(
            current.document,
            multi.filter((i) => !locked.includes(`furniture:${i}`)),
            "move",
            { x: dx, y: dy },
          )
        : current.handle === "rotate"
          ? rotateFurniture(
              current.document,
              current.target.index,
              rotationFromPointer(
                current.document.furniture.items[current.target.index],
                start,
                p,
                event.shiftKey ? 15 : 1,
              ),
            )
          : moveSelection(
              current.document,
              current.target,
              dx,
              dy,
              current.handle,
            );
    const fitted = fitOutline(current.document, next);
    drag.current.latest = fitted;
    setPreview(fitted);
  };
  const end = (event, cancel = false) => {
    if (navigation.finishPan(event, cancel)) return;
    const current = drag.current;
    drag.current = null;
    if (svg.current.hasPointerCapture(event.pointerId))
      svg.current.releasePointerCapture(event.pointerId);
    if (!cancel && current?.latest)
      draft.commit(
        current.target.type === "furniture" &&
          !current.handle &&
          multi.length < 2
          ? snapFurniture(current.latest, current.target.index)
          : current.latest,
      );
    setPreview(null);
  };
  const startPlacement = (template) => {
    setArchitecturePlacement(null);
    validateFurnitureTemplate(draft.document, template);
    if (!draft.document.layout.rooms.length)
      throw Error("请先创建空间，再放置家具。");
    cancelOpening();
    setDrawing(null);
    setPendingDelete(null);
    navigation.setPanMode(false);
    setSelected(null);
    setMulti([]);
    setTool("furniture");
    setPreview(null);
    placementCommitted.current = false;
    const preferredRoomId =
      item?.room_id || (selected?.type === "rooms" ? item?.id : null);
    const suggestion = initialPlacement(
      draft.document,
      template,
      preferredRoomId,
    );
    setPlacement({
      template: clone(template),
      point: suggestion ? { x: suggestion.x, y: suggestion.y } : null,
      rotation: suggestion?.rotation ?? template.rotation ?? 0,
      suggested: !!suggestion,
      preferredRoomId,
    });
    setError("");
  };
  const movePlacement = (point) =>
    setPlacement((current) =>
      current ? { ...current, point, suggested: false } : null,
    );
  const placementResult =
    placement?.point && draft.document
      ? furniturePlacementAt(
          draft.document,
          placement.template,
          placement.point,
          placement.rotation,
        )
      : null;
  const confirmPlacement = (point = placement?.point) => {
    if (!placement || !point || busy || placementCommitted.current) return;
    const result = furniturePlacementAt(
      draft.document,
      placement.template,
      point,
      placement.rotation,
    );
    movePlacement(point);
    if (!result.valid) return;
    const next = commitFurniturePlacement(
      draft.document,
      placement.template,
      point,
      placement.rotation,
    );
    placementCommitted.current = true;
    draft.commit(next);
    select(
      "furniture",
      next.furniture.items.length - 1,
      next.furniture.items.at(-1),
    );
  };
  const autoPlacement = () => {
    try {
      const next = placeLibraryFurniture(
        draft.document,
        placement.template,
        placement.preferredRoomId,
      );
      const candidate = next.furniture.items.at(-1);
      setPlacement((current) => ({
        ...current,
        point: { x: candidate.x, y: candidate.y },
        rotation: candidate.rotation,
        suggested: true,
      }));
      setError("");
    } catch (e) {
      setError(e.message);
    }
  };
  const useLibrary = (template) => {
    startPlacement(template);
    setLibraryOpen(false);
  };
  useEffect(() => {
    if (
      !placementRequest ||
      !draft.document ||
      consumedPlacement.current === placementRequest.id
    )
      return;
    consumedPlacement.current = placementRequest.id;
    try {
      useLibrary(placementRequest.template);
    } catch (e) {
      setError(e.message);
    }
    onPlacementConsumed?.();
  }, [placementRequest, draft.document]);
  const useDiy = (design, { preserveSize = true } = {}) => {
    const next = clone(draft.document);
    if (diyOpen.mode === "edit") {
      const target = next.furniture.items[diyOpen.index];
      if (!target || target.kind !== "custom")
        throw Error("选中家具已变化，请重新打开编辑。");
      Object.assign(target, updatePlacedDesign(target, design, preserveSize));
      reconcileFurnitureRoom(next, target);
    } else {
      startPlacement(placedDesign(design, { x: 0, y: 0 }, ""));
      setDiyOpen(null);
      return;
    }
    if (
      next.furniture.items.reduce(
        (sum, f) => sum + (f.diy?.parts.length || 0),
        0,
      ) > 512
    )
      throw Error("单个户型最多容纳 512 个 DIY 部件，请简化素材或减少数量。");
    draft.commit(next);
    setError("");
  };
  const addFurniture = () => {
    const sizes = {
      sofa: [2, 0.85, 0.85],
      bed: [1.5, 2, 0.9],
      table: [1.2, 0.8, 0.75],
      chair: [0.45, 0.45, 0.8],
      cabinet: [1, 0.45, 1.5],
      counter: [1.2, 0.6, 0.85],
      bathtub: [0.7, 1.5, 0.6],
      toilet: [0.4, 0.65, 0.75],
      sink: [0.6, 0.45, 0.85],
      plant: [0.4, 0.4, 0.8],
      rug: [1.5, 1, 0.03],
      desk: [1.2, 0.6, 0.75],
      shower: [0.9, 0.9, 2.1],
      shower_walk_in: [1, 1, 2.1],
      shower_open: [0.9, 0.9, 2.1],
      refrigerator: [0.65, 0.65, 1.8],
      television: [1.24, 0.42, 1.36],
      wall_television: [1.24, 0.1, 0.71],
      tv_console: [1.8, 0.4, 0.52],
      coffee_table: [1.1, 0.62, 0.42],
      side_table: [0.45, 0.45, 0.55],
      nightstand: [0.48, 0.4, 0.52],
      bookshelf: [0.9, 0.32, 1.85],
      shoe_cabinet: [1, 0.35, 1.05],
      washing_machine: [0.6, 0.62, 0.85],
      dishwasher: [0.6, 0.6, 0.85],
      oven: [0.6, 0.6, 0.85],
      armchair: [0.78, 0.8, 0.86],
      bench: [0.9, 0.36, 0.46],
    }[furnitureKind];
    try {
      startPlacement({
        kind: furnitureKind,
        name: furnitureNames[furnitureKind],
        width: sizes[0],
        depth: sizes[1],
        height: sizes[2],
        elevation: furnitureKind === "wall_television" ? 1.05 : 0,
        rotation: 0,
      });
    } catch (e) {
      setError(e.message);
    }
  };
  const addOpening = (kind, targetId = targetWallId) => {
    setArchitecturePlacement(null);
    const next = clone(draft.document),
      wall = next.layout.walls.find((wall) => wall.id === targetId);
    if (!wall) {
      setError("请先选择要安装门窗或通道的墙体。");
      return;
    }
    if (next.layout.openings.length >= 80) {
      setError("最多可放置 80 个门窗或通道。");
      return;
    }
    setWallId(targetId);
    setSelected(null);
    setTool(kind === "passage" ? "passages" : "openings");
    setDrawing(null);
    setPendingDelete(null);
    setPickingWall(false);
    setOpeningAnchor(null);
    setOpeningPreview(null);
    setOpeningKind(kind);
    setOpeningSequence((value) => value + 1);
    setError("");
  };
  const commitOpening = (opening) => {
    if (busy) return;
    const next = clone(draft.document);
    const errors = validateOpening(next.layout, opening);
    if (errors.length) {
      setError(errors.join(" "));
      return;
    }
    next.layout.openings.push(opening);
    draft.commit(next);
    select("openings", next.layout.openings.length - 1, opening);
  };
  const remove = () => {
    if (!item || busy || locked.includes(`${selected.type}:${selected.index}`))
      return;
    setPendingDelete({ ...selected });
    setDeleteFurniture(false);
  };
  const confirmRemove = () => {
    try {
      draft.commit(
        removeObject(draft.document, pendingDelete, deleteFurniture),
      );
      setSelected(null);
      setMulti([]);

      setPendingDelete(null);
      setError("");
    } catch (e) {
      setError(e.message);
    }
  };
  const startDrawing = (type) => {
    setArchitecturePlacement(null);
    cancelOpening();
    setDrawing({ type, points: [] });
    setPendingDelete(null);
    setSelected(null);
    navigation.reset();
    setError("");
  };
  const finishDrawing = (points = drawing?.points) => {
    if (!drawing || busy) return;
    try {
      const next = clone(draft.document);
      if (drawing.type === "walls") {
        if (
          points.length !== 2 ||
          Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y) <
            0.05
        )
          throw Error("墙体需要两个不同端点，长度至少 5 厘米。");
        if (next.layout.walls.length >= 120) throw Error("最多支持 120 面墙。");
        next.layout.walls.push({
          id: `manual_${crypto.randomUUID().slice(0, 12)}`,
          start: points[0],
          end: points[1],
          thickness: 0.12,
          height: 2.7,
          exterior: false,
          finish: "default",
        });
        select("walls", next.layout.walls.length - 1, next.layout.walls.at(-1));
      } else {
        if (
          points.length < 3 ||
          !simplePolygon(points) ||
          polygonArea(points) < 0.2
        )
          throw Error("请绘制至少三个不交叉的角点，空间至少 0.2 ㎡。");
        if (next.layout.rooms.length >= 35) throw Error("最多支持 35 个空间。");
        if (
          next.layout.rooms.some(
            (r) =>
              simplePolygon(r.polygon) && overlapArea(points, r.polygon) > 1e-6,
          )
        )
          throw Error(
            "新增空间与已有空间重叠。请先缩小或删除原空间，也可以使用「拆分空间」。",
          );
        next.layout.rooms.push({
          id: `room_${crypto.randomUUID().slice(0, 12)}`,
          name: `新空间 ${next.layout.rooms.length + 1}`,
          kind: "other",
          polygon: points,
          floor_finish: "default",
          floor_enabled: true,
        });
        select("rooms", next.layout.rooms.length - 1);
      }
      draft.commit(next);
      setDrawing(null);
      setError("");
    } catch (e) {
      setError(e.message);
    }
  };
  const drawPoint = (event) => {
    if (!drawing || busy || event.button !== 0) return;
    event.preventDefault();
    const p = pointAt(event),
      point = {
        x: round(Math.round(p.x / step) * step),
        y: round(Math.round(p.y / step) * step),
      };
    if (Math.abs(point.x) > 60 || Math.abs(point.y) > 60) {
      setError("坐标必须位于 -60～60 米范围。");
      return;
    }
    if (drawing.points.some((p) => p.x === point.x && p.y === point.y)) return;
    if (drawing.points.length >= (drawing.type === "walls" ? 2 : 24)) return;
    const points = [...drawing.points, point];
    setDrawing({ ...drawing, points });
    if (drawing.type === "walls" && points.length === 2) finishDrawing(points);
  };
  const save = async () => {
    if (
      !document ||
      issues.length ||
      busy ||
      saveLock.current ||
      drawing ||
      pendingDelete ||
      openingKind ||
      architecturePlacement ||
      placement ||
      aiPreview
    )
      return;
    const invalidInput = root.current.querySelector(
      'input:invalid, input[aria-invalid="true"]',
    );
    if (invalidInput) {
      invalidInput.focus();
      setError("请先修正标红的输入值，再保存三维版本。");
      return;
    }
    saveLock.current = true;
    completion.reset();
    setBusy(true);
    setError("");
    try {
      if (reviewing) {
        await projects.confirmStructure(job.id, {
          layout: draft.document.layout,
          reviewed: true,
          revision: job.result.revision,
        });
        if ((await completion.finish()) && activeNow.current) onClose();
      } else {
        const result = await projects.edit(
          job.id,
          {
            name: name.trim() || "人工设计方案",
            ...draft.document,
          },
          { selectResult: false },
        );
        if ((await completion.finish()) && activeNow.current) {
          if (onLayoutSaved) onLayoutSaved(result, { base: draft.base, current: draft.document, url: job.result.model_url });
          else projects.select(result);
        }
      }
    } catch (e) {
      setError(e.message);
    } finally {
      saveLock.current = false;
      setBusy(false);
    }
  };
  const returnAction = editorReturnAction({
    returnToRoam: !!onLayoutSaved,
    draft,
    reviewing,
    busy,
    proposalPreview: !!aiPreview,
    issues,
    name,
    drawing,
    pendingDelete,
    openingKind,
    placement: placement || architecturePlacement,
  });
  const returnToPreview = () => {
    if (busy || saveLock.current) return;
    const invalid = root.current?.querySelector(
      'input:invalid, input[aria-invalid="true"]',
    );
    if (invalid) {
      invalid.focus();
      setError("请先修正输入值，或按 Esc 放弃该项输入。");
      return;
    }
    onClose();
  };
  if (!document)
    return (
      <div className="empty-state">
        {draft.error ? (
          <>
            <AlertTriangle size={26} />
            <h2>无法读取可编辑户型</h2>
            <p>{draft.error}</p>
          </>
        ) : (
          <p>正在读取墙体、地板、门窗和家具。</p>
        )}
        {draft.error && (
          <button className="secondary-button" onClick={draft.reload}>
            重新读取
          </button>
        )}
        <button className="text-button" onClick={onClose}>
          {reviewing ? "返回结构核对" : onLayoutSaved ? "返回漫游" : "返回三维预览"}
        </button>
      </div>
    );
  const entries = objectEntries(document, tool);
  const filteredEntries = searchEntries(entries, query, document.layout.rooms);
  const openingChoices =
    tool === "passages"
      ? { passage: "开放通道" }
      : { door: "门", window: "窗户" };
  const box = bounds(draft.document.layout),
    w = box.width / zoom,
    h = box.height / zoom;
  const viewBox = `${(focusPoint?.x ?? box.x + box.width / 2) - w / 2} ${(focusPoint?.y ?? box.y + box.height / 2) - h / 2} ${w} ${h}`;
  const active = (type, index) =>
    (selected?.type === type && selected.index === index) ||
    (type === "furniture" && multi.includes(index));
  const selectedName = item
    ? labelFor(item, selected.type, selected.index, document.furniture.items)
    : "选择一个对象";
  const renderNumber = (label, key, min, max, unit = "m") => (
    <NumberField
      key={key}
      label={label}
      value={item[key] ?? (key === "elevation" ? 0 : undefined)}
      min={min}
      max={max}
      unit={unit}
      onCommit={(value) => patchFields({ [key]: value })}
    />
  );
  if (libraryOpen)
    return (
      <AssetLibrary
        architectureJob={job}
        architectureDocument={document}
        selectedWallId={
          selected?.type === "walls"
            ? document.layout.walls[selected.index]?.id
            : selected?.type === "openings"
              ? document.layout.openings[selected.index]?.wall_id
              : ""
        }
        onApplyBoundary={(request) => {
          if (request.placement || request.lightPreset) {
            beginArchitecturePlacement(request);
            setLibraryOpen(false);
            return;
          }
          const { wallId, configuration } = request;
          const next = applyArchitecture(document, wallId, configuration);
          const result = commitParameter(next);
          if (result !== true)
            throw Error(
              typeof result === "string" ? result : "请先完成当前编辑。",
            );
          const selection = architectureSelection(
            document,
            next,
            wallId,
            configuration,
          );
          setTool(
            selection.type === "openings"
              ? next.layout.openings[selection.index].kind === "passage"
                ? "passages"
                : "openings"
              : "walls",
          );
          setSelected(selection);
          setLibraryOpen(false);
        }}
        materialRooms={document.layout.rooms.filter(
          (r) => r.floor_enabled !== false,
        )}
        materialRoomId={
          selected?.type === "rooms"
            ? document.layout.rooms[selected.index]?.id
            : "all"
        }
        floorOnly
        initialAssetType={
          libraryOpen === "lighting"
            ? "lighting"
            : libraryOpen === "architecture"
              ? "architecture"
              : libraryOpen === "materials"
                ? "materials"
                : "models"
        }
        onApplyMaterial={({ materialId, roomId }) => {
          draft.commit((next) => {
            for (const room of next.layout.rooms) {
              if (
                (roomId === "all" || room.id === roomId) &&
                room.floor_enabled !== false
              )
                room.floor_material = materialId;
            }
            return next;
          }, false);
          setTool("rooms");
          setSelected({
            type: "rooms",
            index: Math.max(
              0,
              document.layout.rooms.findIndex((r) => r.id === roomId),
            ),
          });
          setLibraryOpen(false);
        }}
        active={isActive}
        targetName={job.name}
        onClose={() => setLibraryOpen(false)}
        onPlace={useLibrary}
        onCreate={(mode) => {
          setLibraryOpen(false);
          setDiyOpen({ mode: mode === "floor" ? "surface" : "add" });
        }}
      />
    );
  if (diyOpen?.mode === "surface")
    return (
      <ProgressBoundary label="正在打开地板材质创作…">
        <SurfaceStudio
          category="floor"
          onLibrary={() => {
            setDiyOpen(null);
            setLibraryOpen("materials");
          }}
        />
      </ProgressBoundary>
    );
  if (diyOpen)
    return (
      <ProgressBoundary label="正在打开家具设计器…">
        <DiyStudio
          onClose={() => setDiyOpen(null)}
          onUse={useDiy}
          active={isActive}
          placementSize={
            diyOpen.mode === "edit"
              ? [
                  document.furniture.items[diyOpen.index].width,
                  document.furniture.items[diyOpen.index].depth,
                  document.furniture.items[diyOpen.index].height,
                ]
              : null
          }
          initialDesign={
            diyOpen.mode === "edit"
              ? document.furniture.items[diyOpen.index]?.diy
              : null
          }
          useLabel={
            diyOpen.mode === "edit" ? "应用到选中家具" : "去户型选择位置"
          }
        />
      </ProgressBoundary>
    );
  const toggleAboveCanvas = focusCanvas || stackedPanels;
  const lightVisibilityToggle = isScene && tool === "lights" && (
    <label className="light-visibility-toggle">
      <input
        type="checkbox"
        checked={showOverheadLights}
        onChange={(event) => setShowOverheadLights(event.target.checked)}
      />
      <span>显示顶部灯具</span>
      <small aria-hidden="true">夜间照明独立控制</small>
    </label>
  );
  const sceneCanvas = (
    <LivePreview
      showOverheadLights={showOverheadLights}
      movementFeedback={movementFeedback}
      document={document}
      committedDocument={aiPreview || draft.document}
      savedModelUrl={job.result?.model_url}
      savedDocument={draft.base}
      focusRequest={focusRequest}
      editError={error}
      onDismissEditError={() => setError("")}
      placement={
        architecturePlacement
          ? {
              active: true,
              kind: activePreset?.light ? "light" : "architecture",
              walls: activePreset?.opening ? document.layout.walls : null,
              ...architectureResult,
            }
          : placement
            ? { active: true, ...placementResult }
            : null
      }
      onPlacementMove={
        architecturePlacement ? moveArchitecturePlacement : movePlacement
      }
      onPlacementConfirm={
        architecturePlacement ? confirmArchitecturePlacement : confirmPlacement
      }
      active={isActive}
      busy={busy || !!aiPreview || !!drawing || pickingWall}
      selected={selected}
      selectionType={tool}
      onRotate={rotate}
      onRotationPreview={previewRotation}
      onRotationFinish={finishRotation}
      onRotationCancel={cancelRotation}
      jobId={job.id}
      onSelect={({ type, index }) => {
        if (drawing || placement || architecturePlacement) return;
        if (pickingWall) {
          if (type === "walls")
            chooseOpeningWall(document.layout.walls[index].id);
          return;
        }
        select(type, index);
      }}
      onGesture={(phase, transform, hitSelection) => {
        if (phase === "start") {
          const target = hitSelection || selected;
          if (
            busy ||
            aiPreview ||
            placement ||
            architecturePlacement ||
            drawing ||
            pickingWall ||
            !target
          )
            return false;
          sceneDrag.current = {
            document: draft.document,
            selection: { ...target },
          };
          select(target.type, target.index);
          return true;
        }
        const gesture = sceneDrag.current;
        if (phase === "cancel") {
          sceneDrag.current = null;
          setPreview(null);
          return;
        }
        if (!gesture) return;
        try {
          if (gesture.document !== draft.document)
            throw Error("设计数据已更新，本次拖动已取消，请重新操作。");
          const next = followAttachments(
            gesture.document,
            applySceneEdit(gesture.document, gesture.selection, transform),
          );
          const violation = lockedChange(gesture.document, next);
          if (violation) throw Error(violation);
          if (phase === "preview") {
            setError("");
            setPreview(next);
            return;
          }
          const errors = problems(next);
          if (errors.length) throw Error(errors[0].text);
          draft.commit(next);
          setError("");
        } catch (e) {
          setError(e.message);
        }
        if (phase === "end") {
          sceneDrag.current = null;
          setPreview(null);
        }
      }}
    />
  );
  return (
      <div
        className={`manual-editor editor-view-${editorView}${focusCanvas ? " canvas-focused" : ""}`}
        ref={root}
      >
        {architecturePlacement && (
          <ArchitecturePlacementBar
            placement={architecturePlacement}
            result={architectureResult}
            busy={busy}
            onChange={(change) =>
              setArchitecturePlacement((p) => ({ ...p, ...change }))
            }
            onConfirm={() => confirmArchitecturePlacement()}
            onCancel={() => {
              setArchitecturePlacement(null);
              setError("");
            }}
          />
        )}
        {placement && (
          <section
            className="furniture-placement-bar"
            aria-label="家具放置"
            data-valid={placementResult?.valid ?? true}
          >
            <div>
              <strong>
                正在放置 ·{" "}
                {placement.template.name ||
                  furnitureNames[placement.template.kind]}
              </strong>
              <span>
                {placementResult?.item.room_id
                  ? `${document.layout.rooms.find((r) => r.id === placementResult.item.room_id)?.name || ""} · `
                  : ""}
                {round(placement.template.width)} ×{" "}
                {round(placement.template.depth)} 米 ·{" "}
                {round(placementResult?.item.rotation ?? placement.rotation)}°
              </span>
              <p role="status">
                {placement.suggested && placementResult?.valid
                  ? "已找到建议落点，尚未添加。确认放置，或移动鼠标换个位置。"
                  : placementResult?.message ||
                    (isWallMounted(placement.template)
                      ? "移动到墙边预览安装位置，点击放下；Esc 取消。"
                      : "移动鼠标预览占地，点击画布放下；R 旋转，Esc 取消。")}
              </p>
              {isWallMounted(placement.template) && (
                <small>靠近墙面自动吸附，方向随墙面调整。</small>
              )}
            </div>
            <div className="furniture-placement-actions">
              <button
                type="button"
                disabled={busy || isWallMounted(placement.template)}
                onClick={() =>
                  setPlacement((p) => ({
                    ...p,
                    rotation: (p.rotation + 90) % 360,
                  }))
                }
              >
                旋转 90°
              </button>
              <button type="button" disabled={busy} onClick={autoPlacement}>
                自动找空位
              </button>
              <button
                type="button"
                disabled={busy || !placementResult?.valid}
                onClick={() => confirmPlacement()}
              >
                确认放置
              </button>
              <button type="button" onClick={() => setPlacement(null)}>
                取消
              </button>
            </div>
          </section>
        )}
        <div className="edit-toolbar">
          <nav className="editor-page-nav" aria-label="人工设计页面">
            <div>
              {[
                ["plan", "平面设计", SquareDashed],
                ["scene", "三维设计", Box],
              ].map(([view, label, Icon]) => (
                <button
                  key={view}
                  aria-label={label}
                  title={label}
                  aria-current={editorView === view ? "page" : undefined}
                  disabled={busy}
                  onClick={() => setEditorView(view)}
                >
                  <Icon size={14} />
                  {view === "plan" ? "平面" : "三维"}
                </button>
              ))}
            </div>
          </nav>
          <div className="edit-tool-tabs" hidden={!!designMode}>
            {tools
              .filter(([id]) =>
                designMode
                  ? ["walls", "rooms"].includes(id)
                  : !reviewing || !["furniture", "lights"].includes(id),
              )
              .map(([id, Icon, label]) => (
                <button
                  key={id}
                  className={tool === id ? "active" : ""}
                  aria-pressed={tool === id}
                  aria-label={label}
                  disabled={busy}
                  onClick={() => {
                    setArchitecturePlacement(null);
                    setTool(id);
                    if (designMode)
                      onDesignModeChange?.(id === "walls" ? "walls" : "floor");
                    setDrawing(null);
                    setPendingDelete(null);
                    cancelOpening();
                    setError("");
                    const first = objectEntries(document, id)[0];
                    const currentWall =
                      selected?.type === "walls"
                        ? document.layout.walls[selected.index]
                        : null;
                    if (["openings", "passages"].includes(id) && currentWall) {
                      setWallId(currentWall.id);
                      setSelected(null);
                    } else {
                      setSelected(
                        first ? { type: first.type, index: first.index } : null,
                      );
                      if (["openings", "passages"].includes(id) && first)
                        setWallId(first.object.wall_id);
                    }
                  }}
                >
                  <Icon size={16} aria-hidden="true" />
                  {id === "rooms" ? (
                    <span>地板<span className="space-detail"> / 空间</span></span>
                  ) : label}
                </button>
              ))}
          </div>
          <div className="edit-history">
            {!isScene && (
              <button
                type="button"
                className="secondary-button plan-compare-toggle"
                aria-label="原图左右对照"
                aria-pressed={compareSource}
                onClick={() => {
                  setSourceLoadFailed(false);
                  setCompareSource(!compareSource);
                }}
              >
                <Columns2 size={15} aria-hidden="true" />
                原图<span>左右</span>对照
              </button>
            )}
            <button
              type="button"
              className="secondary-button"
              aria-pressed={focusCanvas}
              aria-label={focusCanvas ? "打开工具与属性" : "专注画布"}
              title={focusCanvas ? "打开工具与属性" : "专注画布"}
              onClick={() => setFocusCanvas(!focusCanvas)}
            >
              <Focus size={15} />
              {focusCanvas && <span>工具<span className="focus-detail">与属性</span></span>}
            </button>
            <button
              title="撤销设计"
              aria-label="撤销设计"
              onClick={() => applyHistory(false)}
              disabled={busy || !draft.canUndo}
            >
              <Undo2 size={16} />
            </button>
            <button
              title="重做设计"
              aria-label="重做设计"
              onClick={() => applyHistory(true)}
              disabled={busy || !draft.canRedo}
            >
              <Redo2 size={16} />
            </button>
            <details className="editor-more">
              <summary>更多</summary>
              <div>
                {!reviewing && draft.dirty && (
                  <button
                    className="text-button"
                    disabled={
                      busy ||
                      !!(
                        drawing ||
                        pendingDelete ||
                        openingKind ||
                        placement ||
                        architecturePlacement ||
                        aiPreview
                      )
                    }
                    onClick={returnToPreview}
                    title="查看上一次生成的完整效果，当前修改仍保留在草稿中。"
                  >
                    查看上一版（保留草稿）
                  </button>
                )}
                <button
                  className="text-button"
                  onClick={() => {
                    setDrawing(null);
                    setPendingDelete(null);
                    cancelOpening();
                    setSelected(null);
                    setMulti([]);
                    setPlacement(null);
                    setArchitecturePlacement(null);
                    draft.reset();
                    setError("");
                  }}
                  disabled={busy}
                >
                  <RotateCcw size={13} />
                  还原原方案
                </button>
              </div>
            </details>
            <button
              className="secondary-button editor-return"
              onClick={returnAction.preview ? returnToPreview : save}
              disabled={returnAction.disabled}
              title={returnAction.detail}
              aria-label={returnAction.label}
            >
              <ArrowLeft size={14} />
              {returnAction.label}
            </button>
          </div>
        </div>
          {drawing && !isScene && (
            <div className="edit-drawing-bar" role="status">
              <span>
                {drawing.type === "walls"
                  ? "在图中点击起点和终点"
                  : "在图中依次点击边界角点，再点击完成"}{" "}
                · 已选 {drawing.points.length} 点
              </span>
              <button
                disabled={busy || !drawing.points.length}
                onClick={() =>
                  setDrawing({
                    ...drawing,
                    points: drawing.points.slice(0, -1),
                  })
                }
              >
                撤回一点
              </button>
              {drawing.type !== "walls" && (
                <button
                  disabled={busy || drawing.points.length < 3}
                  onClick={() => finishDrawing()}
                >
                  完成绘制
                </button>
              )}
              <button
                disabled={busy}
                onClick={() => {
                  setDrawing(null);
                  setError("");
                }}
              >
                取消绘制
              </button>
            </div>
          )}
        {toggleAboveCanvas && lightVisibilityToggle}
        <div className="edit-columns">
          <aside
            className="edit-library edit-properties"
            aria-label="对象库与添加"
          >
            <div
              className="editor-sidebar-tabs"
              role="group"
              aria-label="对象面板"
            >
              <button
                aria-pressed={sidebarTab === "objects"}
                onClick={() => setSidebarTab("objects")}
              >
                已放置 <small>{entries.length}</small>
              </button>
              <button
                aria-pressed={sidebarTab === "add"}
                onClick={() => setSidebarTab("add")}
              >
                <Plus size={14} />
                添加
              </button>
            </div>
            {!toggleAboveCanvas && lightVisibilityToggle}
            <fieldset disabled={busy || (!!drawing && !isScene)}>
              <div
                className="edit-section object-browser"
                hidden={sidebarTab !== "objects"}
              >
                <div className="section-heading">
                  <h2>当前对象</h2>
                  <MousePointer2 size={14} />
                </div>
                <label className="edit-label">
                  <input
                    type="search"
                    aria-label="查询设计对象"
                    placeholder={
                      tool === "furniture"
                        ? "搜索家具名称、类型或所属空间"
                        : "搜索名称、类型或编号"
                    }
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </label>
                <p className="field-note">
                  找到 {filteredEntries.length} / {entries.length} 个对象
                  {!isScene && tool === "furniture" && " · Shift 点击多选"}
                </p>
                <div className="edit-object-list" aria-label="设计对象列表">
                  {filteredEntries.map(({ object, index, type }) => (
                    <button
                      key={`${type}:${object.edit_id || object.id || index}`}
                      aria-pressed={active(type, index)}
                      onClick={(e) => {
                        if (type === "furniture")
                          setMulti((v) =>
                            e.shiftKey
                              ? v.includes(index)
                                ? v.filter((i) => i !== index)
                                : [...v, index]
                              : [index],
                          );
                        select(type, index);
                      }}
                    >
                      <span>
                        {labelFor(
                          object,
                          type,
                          index,
                          document.furniture.items,
                        )}
                      </span>
                      <small>
                        {type === "furniture"
                          ? document.layout.rooms.find(
                              (r) => r.id === object.room_id,
                            )?.name
                          : type === "walls"
                            ? resolveMaterial(object.wall_material)?.name ||
                              "基础饰面"
                            : type === "rooms"
                              ? resolveMaterial(object.floor_material)?.name ||
                                "基础地板"
                              : "点击编辑"}
                      </small>
                    </button>
                  ))}
                </div>
                {tool === "furniture" && document.furniture.items.some((f) => f.edit_hidden) && (
                  <button
                    type="button"
                    onClick={() =>
                      draft.commit((next) => {
                        next.furniture.items.forEach((f) => (f.edit_hidden = false));
                        return next;
                      }, false)
                    }
                  >
                    显示隐藏家具
                  </button>
                )}
                {query && !filteredEntries.length && (
                  <p className="field-note">
                    没有匹配的对象，修改关键词或清空搜索。
                  </p>
                )}
                {item && (
                  <button
                    className="text-button"
                    onClick={() => locate(selected.type, selected.index)}
                  >
                    定位选中对象
                  </button>
                )}
                {!entries.length && (
                  <p className="field-note">当前没有此类对象，请添加新对象。</p>
                )}
              </div>
              <div
                className="edit-section object-adder"
                hidden={sidebarTab !== "add"}
              >
                <div className="section-heading">
                  <h2>添加对象</h2>
                  <Plus size={14} />
                </div>
                {["walls", "openings", "passages"].includes(tool) && (
                  <ArchitecturePicker
                    tool={tool}
                    onChoose={(presetId) =>
                      beginArchitecturePlacement({
                        configuration: { preset_id: presetId },
                        placement: true,
                      })
                    }
                  />
                )}
                {tool === "lights" && (
                  <>
                    <button
                      className="secondary-button"
                      onClick={() => setLibraryOpen("lighting")}
                    >
                      从灯具素材库选择
                    </button>
                    <div className="add-furniture">
                      <select
                        aria-label="新增灯具类型"
                        value={lightKind}
                        onChange={(e) => setLightKind(e.target.value)}
                      >
                        {Object.entries(lightNames).map(([id, name]) => (
                          <option key={id} value={id}>
                            {name}
                          </option>
                        ))}
                      </select>
                      <button
                        className="secondary-button"
                        onClick={() => {
                          beginArchitecturePlacement({
                            lightPreset: lightKind,
                          });
                        }}
                      >
                        <Plus size={13} />
                        添加灯具
                      </button>
                    </div>
                    <p className="field-note">
                      生成最新三维效果后，可在设计预览查看灯光效果。最多 12
                      盏灯，可单独开关。
                    </p>
                  </>
                )}
                {tool === "furniture" && (
                  <button
                    className="diy-library-trigger"
                    onClick={() => {
                      setPlacement(null);
                      setLibraryOpen(true);
                    }}
                  >
                    <Armchair size={14} />从 GLB 素材库添加
                  </button>
                )}
                {tool === "furniture" && (
                  <button
                    className="diy-library-trigger"
                    onClick={() => {
                      setPlacement(null);
                      setDiyOpen({ mode: "add" });
                    }}
                  >
                    <Sparkles size={14} />
                    DIY 素材库
                  </button>
                )}
                {tool === "furniture" && (
                  <div className="add-furniture">
                    <select
                      aria-label="新增家具类型"
                      value={furnitureKind}
                      onChange={(e) => setFurnitureKind(e.target.value)}
                    >
                      {Object.entries(furnitureNames)
                        .filter(([id]) => !["custom", "model"].includes(id))
                        .map(([id, name]) => (
                          <option key={id} value={id}>
                            {name}
                          </option>
                        ))}
                    </select>
                    <button className="secondary-button" onClick={addFurniture}>
                      <Plus size={13} />
                      选择位置
                    </button>
                  </div>
                )}
                {tool === "furniture" && (
                  <MyFurniture onPlace={startPlacement} />
                )}
                {tool === "walls" && (
                  <button
                    className="secondary-button full-width"
                    onClick={() => startDrawing("walls")}
                  >
                    <Plus size={14} />
                    {isScene ? "添加墙体" : "绘制新墙体"}
                  </button>
                )}
                {tool === "rooms" && (
                  <>
                    <button
                      className="secondary-button full-width"
                      onClick={() => startDrawing("rooms")}
                    >
                      <Plus size={14} />
                      {isScene ? "添加空间 / 地板" : "绘制新空间 / 地板"}
                    </button>
                    <p className="field-note">
                      {isScene
                        ? "输入空间边界坐标后添加，新增空间不能与已有空间重叠。"
                        : "在空白区域依次点击角点，轮廓自动适配新增空间。已有空间占满时，可先拆分空间或删除原空间再重画。"}
                    </p>
                  </>
                )}
                {isScene && drawing && (
                  <SceneStructureForm
                    key={drawing.type}
                    type={drawing.type}
                    origin={center(document.layout.outline)}
                    onCreate={finishDrawing}
                    onCancel={() => setDrawing(null)}
                  />
                )}
                {["openings", "passages"].includes(tool) && (
                  <>
                    <label className="edit-label">
                      添加到墙体
                      <select
                        aria-label="添加开口的墙体"
                        value={targetWallId}
                        disabled={!document.layout.walls.length}
                        onChange={(e) => chooseOpeningWall(e.target.value)}
                      >
                        {document.layout.walls.map((wall, index) => (
                          <option key={wall.id} value={wall.id}>
                            {labelFor(wall, "walls", index)} ·{" "}
                            {wallLength(wall).toFixed(2)} m
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      className="secondary-button pick-opening-wall"
                      aria-label={
                        isScene ? "在三维中选择安装墙体" : "在图上选择安装墙体"
                      }
                      aria-pressed={pickingWall}
                      disabled={!document.layout.walls.length}
                      onClick={() => {
                        setPickingWall((value) => !value);
                        navigation.setPanMode(false);
                      }}
                    >
                      <MousePointer2 size={13} />
                      {pickingWall
                        ? "取消选墙"
                        : isScene
                          ? "在三维中选墙"
                          : "在图上选墙"}
                    </button>
                    <p className="field-note">
                      {isScene
                        ? "可从列表选择安装墙体，或开启选墙后点击三维墙面。"
                        : pickingWall
                          ? "点击目标墙线，绿色高亮表示安装墙体。"
                          : "可从列表选择，也可直接点击图上的墙线。"}
                    </p>
                    <div className="edit-opening-add">
                      {Object.entries(openingChoices).map(([kind, name]) => (
                        <button
                          key={kind}
                          disabled={!document.layout.walls.length}
                          onClick={() => addOpening(kind)}
                        >
                          <Plus size={12} />
                          {name}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </fieldset>
          </aside>
          {isScene ? (
            sceneCanvas
          ) : (
            <section className={`plan-editor-canvas${compareSource ? " comparing-source" : ""}`}>
              {compareSource && (
                <figure className="plan-source-pane">
                  <figcaption>上传原图</figcaption>
                  {sourceLoadFailed ? (
                    <p role="status">原图未能加载</p>
                  ) : (
                    <img
                      src={sourceUrl}
                      alt="上传的原始户型图"
                      onError={() => setSourceLoadFailed(true)}
                    />
                  )}
                </figure>
              )}
              {movementFeedback && (
                <div
                  className="placement-advice"
                  data-warning={movementFeedback.warning}
                >
                  {movementFeedback.text}
                  <small>摆放参考 · 松手后保留检查建议</small>
                </div>
              )}
              <div className="plan-sheet-head">
                <span>
                  <i />
                  {compareSource ? "当前平面" : "俯视设计 · 图纸坐标：米"}
                </span>
                <small>平面设计 · 修改自动保留为草稿</small>
              </div>
              <svg
                ref={svg}
                viewBox={viewBox}
                role="application"
                aria-label="人工设计平面图"
                aria-describedby={`plan-navigation-${job.id}`}
                tabIndex={0}
                className={
                  navigation.panning
                    ? "is-panning"
                    : navigation.panMode || navigation.spaceHeld
                      ? "can-pan"
                      : ""
                }
                onPointerEnter={navigation.onPointerEnter}
                onPointerLeave={navigation.onPointerLeave}
                onPointerDownCapture={(event) => {
                  if (
                    (placement || architecturePlacement) &&
                    event.button === 0 &&
                    !navigation.spaceHeld &&
                    !navigation.panMode
                  ) {
                    event.preventDefault();
                    event.stopPropagation();
                    placementPointer.current = {
                      id: event.pointerId,
                      x: event.clientX,
                      y: event.clientY,
                    };
                    svg.current.setPointerCapture(event.pointerId);
                    if (architecturePlacement)
                      moveArchitecturePlacement(pointAt(event));
                    else movePlacement(pointAt(event));
                    return;
                  }
                  navigation.onPointerDownCapture(event);
                }}
                onPointerDown={(event) => {
                  lastNavigationClick.current = !drawing;
                  if (drawing) drawPoint(event);
                  else if (event.button === 0) navigation.beginPan(event);
                }}
                onDoubleClick={() => {
                  if (!drawing && lastNavigationClick.current)
                    navigation.reset();
                }}
                onPointerMove={pointerMove}
                onPointerUpCapture={(event) => {
                  const down = placementPointer.current;
                  if (!down || down.id !== event.pointerId) return;
                  placementPointer.current = null;
                  event.preventDefault();
                  event.stopPropagation();
                  if (svg.current.hasPointerCapture(event.pointerId))
                    svg.current.releasePointerCapture(event.pointerId);
                  const rect = svg.current.getBoundingClientRect();
                  if (
                    (placement || architecturePlacement) &&
                    Math.hypot(
                      event.clientX - down.x,
                      event.clientY - down.y,
                    ) <= 5 &&
                    event.clientX >= rect.left &&
                    event.clientX <= rect.right &&
                    event.clientY >= rect.top &&
                    event.clientY <= rect.bottom
                  ) {
                    if (architecturePlacement)
                      confirmArchitecturePlacement(pointAt(event));
                    else confirmPlacement(pointAt(event));
                  }
                }}
                onPointerCancelCapture={() => {
                  placementPointer.current = null;
                }}
                onPointerUp={(e) => end(e)}
                onPointerCancel={(e) => end(e, true)}
                onLostPointerCapture={(e) => {
                  placementPointer.current = null;
                  if (navigation.finishPan(e, true)) return;
                  if (drag.current) end(e, true);
                }}
                onKeyDown={(e) => {
                  if (placement) return;
                  if (e.key === "Escape") {
                    navigation.finishPan(null, true);
                    drag.current = null;
                    setPreview(null);
                    setDrawing(null);
                    setPendingDelete(null);
                    cancelOpening();
                    return;
                  }
                  if (
                    drag.current ||
                    navigation.panMode ||
                    navigation.spaceHeld
                  )
                    return;
                  if (
                    selected?.type === "furniture" &&
                    ["[", "]"].includes(e.key)
                  ) {
                    e.preventDefault();
                    rotate(
                      item.rotation +
                        (e.key === "[" ? -1 : 1) * (e.shiftKey ? 90 : 15),
                    );
                    return;
                  }
                  const offsets = {
                    ArrowLeft: [-step, 0],
                    ArrowRight: [step, 0],
                    ArrowUp: [0, -step],
                    ArrowDown: [0, step],
                  };
                  if (offsets[e.key] && item && !drawing) {
                    e.preventDefault();
                    move(
                      ...offsets[e.key].map((v) => v * (e.shiftKey ? 10 : 1)),
                    );
                  }
                }}
              >
                <defs>
                  <pattern
                    id={`grid-${job.id}`}
                    width=".5"
                    height=".5"
                    patternUnits="userSpaceOnUse"
                  >
                    <path
                      d="M .5 0 L 0 0 0 .5"
                      fill="none"
                      stroke="#738a891c"
                      strokeWidth=".015"
                    />
                  </pattern>
                </defs>
                <rect
                  data-plan-background="true"
                  x={box.x - 60}
                  y={box.y - 60}
                  width={box.width + 120}
                  height={box.height + 120}
                  fill="#eaf0e8"
                />
                <rect
                  data-plan-background="true"
                  x={box.x - 60}
                  y={box.y - 60}
                  width={box.width + 120}
                  height={box.height + 120}
                  fill={`url(#grid-${job.id})`}
                />
                <polygon
                  data-plan-outline="true"
                  points={document.layout.outline
                    .map((p) => `${p.x},${p.y}`)
                    .join(" ")}
                  pointerEvents="none"
                  fill="#d9e2d7"
                  stroke="#718375"
                  strokeWidth=".025"
                  strokeDasharray=".09 .07"
                />
                {document.layout.rooms.map((room, index) => {
                  const p = center(room.polygon);
                  return (
                    <g key={room.id}>
                      <polygon
                        role="button"
                        aria-label={`选择地板 ${room.name}`}
                        tabIndex={tool === "rooms" ? 0 : -1}
                        onKeyDown={(e) => {
                          if (placement) return;
                          if (e.key === "Enter") select("rooms", index);
                        }}
                        points={room.polygon
                          .map((p) => `${p.x},${p.y}`)
                          .join(" ")}
                        fill={floorColor(
                          room,
                          floorColors[room.floor_finish || "default"],
                        )}
                        fillOpacity={room.floor_enabled === false ? 0.12 : 0.78}
                        stroke={active("rooms", index) ? "#367e64" : "#b7c4b2"}
                        strokeWidth={active("rooms", index) ? 0.05 : 0.015}
                        style={{
                          pointerEvents:
                            tool === "rooms" && !drawing ? "auto" : "none",
                          cursor: "move",
                        }}
                        onPointerDown={
                          tool === "rooms"
                            ? (e) => begin(e, { type: "rooms", index })
                            : undefined
                        }
                      />
                      <text
                        x={p.x}
                        y={p.y - 0.12}
                        textAnchor="middle"
                        className="room-plan-label"
                      >
                        {room.name}
                      </text>
                      <text
                        x={p.x}
                        y={p.y + 0.13}
                        textAnchor="middle"
                        className="room-area-label"
                      >
                        {polygonArea(room.polygon).toFixed(1)} ㎡
                      </text>
                    </g>
                  );
                })}
                {document.layout.walls.map((wall, index) => (
                  <g
                    key={wall.id}
                    role="button"
                    aria-label={`${openingTool ? "选择安装墙体" : "选择墙体"} ${index + 1}`}
                    tabIndex={tool === "walls" || openingTool ? 0 : -1}
                    onKeyDown={(e) => {
                      if (placement) return;
                      if (e.key === "Enter" && !busy && !drawing) {
                        e.preventDefault();
                        e.stopPropagation();
                        if (openingTool) chooseOpeningWall(wall.id);
                        else select("walls", index);
                      }
                    }}
                    onPointerDown={
                      tool === "walls"
                        ? (e) => begin(e, { type: "walls", index })
                        : openingTool && !drawing
                          ? (e) => {
                              if (busy || e.button !== 0) return;
                              e.preventDefault();
                              e.stopPropagation();
                              lastNavigationClick.current = false;
                              svg.current.focus({ preventScroll: true });
                              chooseOpeningWall(wall.id, pointAt(e));
                            }
                          : undefined
                    }
                    style={{
                      pointerEvents:
                        tool === "walls" || openingTool ? "auto" : "none",
                      cursor: openingTool ? "pointer" : "move",
                    }}
                  >
                    <line
                      x1={wall.start.x}
                      y1={wall.start.y}
                      x2={wall.end.x}
                      y2={wall.end.y}
                      stroke="transparent"
                      strokeWidth={Math.max(0.22, wall.thickness + 0.12)}
                    />
                    <line
                      x1={wall.start.x}
                      y1={wall.start.y}
                      x2={wall.end.x}
                      y2={wall.end.y}
                      stroke={
                        active("walls", index) ||
                        (openingTool && targetWallId === wall.id)
                          ? "#318765"
                          : resolveMaterial(wall.wall_material)?.color ||
                            (wall.exterior ? "#445a55" : "#748880")
                      }
                      strokeWidth={
                        wall.thickness +
                        (openingTool && targetWallId === wall.id ? 0.04 : 0)
                      }
                      strokeLinecap="square"
                    />
                  </g>
                ))}
                {openingKind &&
                  openingPreview &&
                  (() => {
                    const { opening, valid } = openingPreview;
                    const wall = document.layout.walls.find(
                      (wall) => wall.id === opening.wall_id,
                    );
                    if (
                      !wall ||
                      ![opening.offset, opening.width].every(Number.isFinite)
                    )
                      return null;
                    const [a, b] = openingPoints(opening, wall);
                    return (
                      <g pointerEvents="none" data-opening-preview="true">
                        <line
                          x1={a.x}
                          y1={a.y}
                          x2={b.x}
                          y2={b.y}
                          stroke={valid ? "#247c93" : "#bb653a"}
                          strokeWidth={wall.thickness + 0.08}
                          strokeDasharray="0.12 0.08"
                        />
                        {opening.kind === "door" &&
                          opening.door_leaf !== false &&
                          Number.isFinite(opening.angle) &&
                          doorLeafSegments(opening, wall).map(
                            ([hinge, tip], leaf) => (
                              <line
                                key={leaf}
                                x1={hinge.x}
                                y1={hinge.y}
                                x2={tip.x}
                                y2={tip.y}
                                stroke={valid ? "#247c93" : "#bb653a"}
                                strokeWidth="0.045"
                                strokeDasharray="0.1 0.06"
                              />
                            ),
                          )}
                        <circle
                          cx={wall.start.x}
                          cy={wall.start.y}
                          r="0.07"
                          fill="#fff"
                          stroke="#247c93"
                          strokeWidth="0.025"
                        />
                        <text
                          x={wall.start.x}
                          y={wall.start.y - 0.2}
                          fontSize="0.16"
                          fill="#264e48"
                        >
                          墙起点
                        </text>
                        <text
                          x={(a.x + b.x) / 2}
                          y={(a.y + b.y) / 2 + 0.32}
                          textAnchor="middle"
                          fontSize="0.18"
                          fill={valid ? "#247c93" : "#a34e27"}
                        >
                          待添加{openingNames[opening.kind]} · {opening.width} m
                        </text>
                      </g>
                    );
                  })()}
                {document.layout.openings.map((opening, index) => {
                  const wall = document.layout.walls.find(
                    (w) => w.id === opening.wall_id,
                  );
                  if (!wall) return null;
                  const [a, b] = openingPoints(opening, wall);
                  const selectable =
                    toolFor("openings", opening) === tool &&
                    !drawing &&
                    !openingKind &&
                    !pickingWall;
                  const color =
                    opening.kind === "window"
                      ? "#5b9bab"
                      : opening.kind === "passage"
                        ? "#b18943"
                        : "#859888";
                  return (
                    <g
                      key={index}
                      role="button"
                      aria-label={`选择${openingNames[opening.kind]} ${index + 1}`}
                      tabIndex={selectable ? 0 : -1}
                      onKeyDown={(e) => {
                        if (placement) return;
                        if (e.key === "Enter") select("openings", index);
                      }}
                      onPointerDown={
                        selectable
                          ? (e) => begin(e, { type: "openings", index })
                          : undefined
                      }
                      style={{
                        pointerEvents: selectable ? "auto" : "none",
                        cursor: "grab",
                      }}
                    >
                      <line
                        x1={a.x}
                        y1={a.y}
                        x2={b.x}
                        y2={b.y}
                        stroke={
                          active("openings", index) ? "#61b78a" : "#eaf0e8"
                        }
                        strokeWidth={wall.thickness + 0.09}
                      />
                      <line
                        x1={a.x}
                        y1={a.y}
                        x2={b.x}
                        y2={b.y}
                        stroke={color}
                        strokeWidth={opening.kind === "window" ? 0.045 : 0.028}
                        strokeDasharray={
                          opening.kind === "window" ? undefined : ".08 .045"
                        }
                      />
                      <line
                        x1={a.x}
                        y1={a.y}
                        x2={b.x}
                        y2={b.y}
                        stroke="transparent"
                        strokeWidth=".3"
                      />
                      {opening.kind === "door" &&
                        opening.door_leaf !== false &&
                        doorLeafSegments(opening, wall).map(([h, t], leaf) => (
                          <line
                            key={leaf}
                            data-door-style={opening.door_style || "hinged"}
                            x1={h.x}
                            y1={h.y}
                            x2={t.x}
                            y2={t.y}
                            stroke="#9b704d"
                            strokeWidth=".045"
                          />
                        ))}
                      {active("openings", index) && (
                        <text
                          x={(a.x + b.x) / 2}
                          y={(a.y + b.y) / 2 - 0.25}
                          className="dimension-label"
                          textAnchor="middle"
                        >
                          {openingNames[opening.kind]} · {opening.width} m
                        </text>
                      )}
                    </g>
                  );
                })}
                {document.furniture.items.map(
                    (f, index) =>
                      !f.edit_hidden && (
                        <g
                          key={index}
                          role="button"
                          aria-label={`选择家具 ${f.name || furnitureNames[f.kind]} ${index + 1}`}
                          tabIndex={tool === "furniture" ? 0 : -1}
                          onKeyDown={(e) => {
                            if (placement) return;
                            if (e.key === "Enter") select("furniture", index);
                          }}
                          transform={`translate(${f.x} ${f.y}) rotate(${f.rotation})`}
                          onPointerDown={
                            tool === "furniture"
                              ? (e) => begin(e, { type: "furniture", index })
                              : undefined
                          }
                          style={{
                            pointerEvents:
                              tool === "furniture" ? "auto" : "none",
                            cursor: "grab",
                            opacity: tool === "furniture" ? 1 : 0.55,
                          }}
                        >
                          <rect
                            x={-f.width / 2}
                            y={-f.depth / 2}
                            width={f.width}
                            height={f.depth}
                            rx=".045"
                            fill={
                              active("furniture", index)
                                ? "#acd9bd"
                                : f.kind === "rug"
                                  ? "#c7bc9f"
                                  : "#d0b792"
                            }
                            fillOpacity={f.kind === "rug" ? 0.5 : 1}
                            stroke={
                              active("furniture", index) ? "#297957" : "#907c5e"
                            }
                            strokeWidth={
                              active("furniture", index) ? 0.04 : 0.018
                            }
                            strokeDasharray={
                              f.kind === "rug" ? ".06 .04" : undefined
                            }
                          />
                          <line
                            x1={-f.width * 0.32}
                            y1={-f.depth * 0.34}
                            x2={f.width * 0.32}
                            y2={-f.depth * 0.34}
                            stroke="#6e79676b"
                            strokeWidth=".025"
                          />
                          <text
                            className="furniture-plan-label"
                            textAnchor="middle"
                            dominantBaseline="middle"
                            fontSize={Math.min(
                              0.16,
                              f.width / 3.5,
                              f.depth / 2.5,
                            )}
                          >
                            {f.name || furnitureNames[f.kind]}
                          </text>
                        </g>
                      ),
                  )}
                {(document.layout.lights || []).map((light, index) => (
                  <g
                    key={light.id}
                    role="button"
                    aria-label={`选择灯具 ${light.name}`}
                    tabIndex={tool === "lights" ? 0 : -1}
                    onKeyDown={(e) => {
                      if (placement) return;
                      if (e.key === "Enter") select("lights", index);
                    }}
                    onPointerDown={
                      tool === "lights" && !drawing
                        ? (e) => begin(e, { type: "lights", index })
                        : undefined
                    }
                    style={{
                      pointerEvents:
                        tool === "lights" && !drawing ? "auto" : "none",
                      cursor: "grab",
                    }}
                  >
                    <circle
                      cx={light.x}
                      cy={light.y}
                      r=".2"
                      fill={
                        light.enabled
                          ? lightColors[light.temperature]
                          : "#abb0a4"
                      }
                      stroke={active("lights", index) ? "#297957" : "#ac8542"}
                      strokeWidth=".035"
                    />
                    <text
                      x={light.x}
                      y={light.y + 0.055}
                      textAnchor="middle"
                      fontSize=".18"
                      fill="#77591e"
                      pointerEvents="none"
                    >
                      ☀
                    </text>
                    <text
                      x={light.x}
                      y={light.y - 0.28}
                      className="dimension-label"
                      textAnchor="middle"
                    >
                      {light.name}
                    </text>
                  </g>
                ))}
                {item &&
                  selected.type === "walls" &&
                  ["start", "end"].map((key) => (
                    <g key={key}>
                      <circle
                        cx={item[key].x}
                        cy={item[key].y}
                        r=".09"
                        fill="#fff"
                        stroke="#297957"
                        strokeWidth=".035"
                        className="plan-handle"
                        onPointerDown={(e) => begin(e, selected, key)}
                        aria-label={`拖动墙体${key === "start" ? "起点" : "终点"}`}
                      />
                      <text
                        x={item[key].x + 0.13}
                        y={item[key].y - 0.13}
                        className="dimension-label"
                      >
                        {key === "start" ? "起点" : "终点"}
                      </text>
                    </g>
                  ))}
                {item &&
                  selected.type === "rooms" &&
                  item.polygon.map((p, index) => (
                    <g key={index}>
                      <circle
                        cx={p.x}
                        cy={p.y}
                        r=".09"
                        fill="#fff"
                        stroke="#297957"
                        strokeWidth=".035"
                        className="plan-handle"
                        onPointerDown={(e) => begin(e, selected, index)}
                        aria-label={`拖动地板角点 ${index + 1}`}
                      />
                      <text
                        x={p.x + 0.13}
                        y={p.y - 0.1}
                        className="dimension-label"
                      >
                        {index + 1}
                      </text>
                    </g>
                  ))}
                {tool === "furniture" && item && !drawing && (
                  <g
                    transform={`translate(${item.x} ${item.y}) rotate(${item.rotation})`}
                  >
                    <line
                      y1={-item.depth / 2}
                      y2={-item.depth / 2 - 0.38}
                      stroke="#297957"
                      strokeWidth=".025"
                      pointerEvents="none"
                    />
                    <circle
                      cy={-item.depth / 2 - 0.38}
                      r=".17"
                      fill="#297957"
                      stroke="#fff"
                      strokeWidth=".03"
                      pointerEvents="none"
                    />
                    <circle
                      cy={-item.depth / 2 - 0.38}
                      r=".34"
                      fill="transparent"
                      className="rotation-handle"
                      role="button"
                      tabIndex={0}
                      aria-label="拖动旋转家具"
                      onPointerDown={(e) => begin(e, selected, "rotate")}
                      onKeyDown={(e) => {
                        if (placement) return;
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          rotate(item.rotation + 15);
                        }
                      }}
                    />
                    <RotateCw
                      x={-0.11}
                      y={-item.depth / 2 - 0.49}
                      size={0.22}
                      strokeWidth={2.6}
                      color="#fff"
                      pointerEvents="none"
                      aria-hidden="true"
                    />
                    <text
                      y={-item.depth / 2 - 0.64}
                      textAnchor="middle"
                      className="dimension-label"
                      transform={`rotate(${-item.rotation} 0 ${-item.depth / 2 - 0.64})`}
                    >
                      {normalizeRotation(item.rotation)}°
                    </text>
                  </g>
                )}
                {drawing && (
                  <g pointerEvents="none">
                    <polyline
                      points={drawing.points
                        .map((p) => `${p.x},${p.y}`)
                        .join(" ")}
                      fill="none"
                      stroke="#db8736"
                      strokeWidth=".05"
                    />
                    {drawing.points.map((p, i) => (
                      <g key={i}>
                        <circle cx={p.x} cy={p.y} r=".07" fill="#db8736" />
                        <text
                          x={p.x + 0.1}
                          y={p.y - 0.1}
                          className="dimension-label"
                        >
                          {i + 1}
                        </text>
                      </g>
                    ))}
                  </g>
                )}
                {selected?.type === "walls" &&
                  item &&
                  wallSides(item, document.layout.rooms).map((side) => (
                    <text
                      key={side.side}
                      x={side.x}
                      y={side.y}
                      textAnchor="middle"
                      fontSize=".16"
                      fill="#175938"
                      stroke="white"
                      strokeWidth=".04"
                      paintOrder="stroke"
                      pointerEvents="none"
                    >
                      {side.label}
                    </text>
                  ))}
                {architectureResult?.item && (
                  <polygon
                    points={furnitureCorners(architectureResult.item)
                      .map((p) => `${p.x},${p.y}`)
                      .join(" ")}
                    fill={architectureResult.valid ? "#10b98133" : "#ef444433"}
                    stroke={architectureResult.valid ? "#047857" : "#dc2626"}
                    strokeWidth="0.035"
                    strokeDasharray="0.10 0.05"
                    pointerEvents="none"
                  />
                )}
                {movementFeedback && (
                  <polygon
                    points={movementFeedback.corners
                      .map((p) => `${p.x},${p.y}`)
                      .join(" ")}
                    fill={movementFeedback.warning ? "#d9773622" : "#2d8b6522"}
                    stroke={movementFeedback.warning ? "#d97736" : "#2d8b65"}
                    strokeWidth=".035"
                    pointerEvents="none"
                  />
                )}
                {placementResult && (
                  <g pointerEvents="none">
                    <polygon
                      points={furnitureCorners(placementResult.item)
                        .map((p) => `${p.x},${p.y}`)
                        .join(" ")}
                      fill={placementResult.valid ? "#10b98133" : "#ef444433"}
                      stroke={placementResult.valid ? "#047857" : "#dc2626"}
                      strokeWidth=".045"
                      strokeDasharray=".12 .06"
                    />
                    <text
                      x={placementResult.item.x}
                      y={placementResult.item.y}
                      textAnchor="middle"
                      fontSize=".18"
                      fill={placementResult.valid ? "#065f46" : "#991b1b"}
                    >
                      待放置
                    </text>
                  </g>
                )}
              </svg>
              <div className="plan-navigation">
                <p
                  className="plan-navigation-hint"
                  id={`plan-navigation-${job.id}`}
                >
                  滚轮缩放 · 拖空白平移 · 空格拖动
                </p>
                <div className="plan-zoom">
                  <div
                    className="plan-navigation-modes"
                    role="group"
                    aria-label="画布操作模式"
                  >
                    <button
                      aria-label="选择并编辑"
                      title="选择／编辑：选择对象，拖动修改布局"
                      aria-pressed={!navigation.panMode}
                      onClick={() => navigation.setPanMode(false)}
                    >
                      <MousePointer2 size={15} />
                    </button>
                    <button
                      aria-label="平移画布"
                      title="平移：在任意位置拖动画布"
                      aria-pressed={navigation.panMode}
                      onClick={() => navigation.setPanMode(true)}
                    >
                      <Hand size={15} />
                    </button>
                  </div>
                  <button
                    aria-label="缩小平面图"
                    onClick={() => navigation.zoomBy(1 / 1.2)}
                  >
                    <Minus size={15} />
                  </button>
                  <span className="plan-zoom-value">
                    {Math.round(zoom * 100)}%
                  </span>
                  <button
                    aria-label="放大平面图"
                    onClick={() => navigation.zoomBy(1.2)}
                  >
                    <Plus size={15} />
                  </button>
                  <button
                    aria-label="适配平面图"
                    title="适配全图（双击空白处或按 0）"
                    onClick={navigation.reset}
                  >
                    <Focus size={15} />
                  </button>
                </div>
              </div>
              <div className="plan-legend">
                <span>
                  <i />
                  墙体
                </span>
                <span>
                  <i className="window" />
                  窗户
                </span>
                <span>
                  <i className="passage" />
                  开放通道
                </span>
                <span>方向键微移 · Shift 加速</span>
              </div>
            </section>
          )}
          <LiveParameterContext.Provider value={isScene && !busy && !drawing}>
            <aside
              key={`${editorView}:${selected?.type}:${item?.edit_id || item?.id || selected?.index}`}
              className="edit-properties edit-inspector"
              aria-label="对象属性"
              tabIndex={-1}
            >
              <div className="inspector-heading">
                <div className="inspector-heading-top">
                  <span>
                    {tool === "rooms"
                      ? "地板设置"
                      : `${tools.find(([id]) => id === tool)?.[2] || "对象"}设置`}
                  </span>
                  {item && (
                    <button
                      type="button"
                      className="inspector-lock"
                      disabled={busy || !!drawing}
                      aria-pressed={locked.includes(
                        `${selected.type}:${selected.index}`,
                      )}
                      aria-label={
                        locked.includes(`${selected.type}:${selected.index}`)
                          ? "解锁对象"
                          : "锁定对象"
                      }
                      title={
                        locked.includes(`${selected.type}:${selected.index}`)
                          ? "解锁后可编辑"
                          : "锁定，防止误操作"
                      }
                      onClick={toggleLock}
                    >
                      {locked.includes(`${selected.type}:${selected.index}`) ? (
                        <LockKeyhole size={14} />
                      ) : (
                        <UnlockKeyhole size={14} />
                      )}
                    </button>
                  )}
                </div>
                {tool === "rooms" ? (
                  <>
                    <FloorRoomTarget
                      rooms={document.layout.rooms}
                      value={selected?.type === "rooms" ? item?.id : ""}
                      disabled={busy || !!drawing || !!placement}
                      onChange={(id) => {
                        const index = document.layout.rooms.findIndex(
                          (room) => room.id === id,
                        );
                        if (index >= 0) select("rooms", index);
                      }}
                    />
                    {selected?.type === "rooms" && item && (
                      <small>
                        {polygonArea(item.polygon).toFixed(1)} ㎡ ·
                        仅应用于此房间
                      </small>
                    )}
                  </>
                ) : (
                  <strong>
                    {openingKind
                      ? `新增${openingNames[openingKind]}`
                      : selectedName}
                  </strong>
                )}
              </div>
              <fieldset
                className="inspector-fields"
                disabled={
                  busy ||
                  !!aiPreview ||
                  !!drawing ||
                  locked.includes(`${selected?.type}:${selected?.index}`)
                }
              >
                {openingKind && (
                  <OpeningComposer
                    key={`${openingKind}-${openingSequence}`}
                    layout={document.layout}
                    wallId={targetWallId}
                    kind={openingKind}
                    anchor={openingAnchor}
                    onPreview={setOpeningPreview}
                    onAdd={commitOpening}
                    onCancel={cancelOpening}
                  />
                )}
                {item && (
                  <div
                    className="edit-section"
                    key={`${selected.type}-${selected.index}-${item.id || item.kind || ""}`}
                  >
                    {selected.type === "lights" && (
                      <LightFields
                        item={item}
                        index={selected.index}
                        document={document}
                        patch={patchFields}
                        renderNumber={renderNumber}
                        setLibraryOpen={setLibraryOpen}
                        onCommit={draft.commit}
                      />
                    )}
                    {selected.type === "furniture" && (
                      <FurnitureFields
                        item={item}
                        index={selected.index}
                        document={document}
                        patch={patchFields}
                        renderNumber={renderNumber}
                        draft={draft}
                        setError={setError}
                        setDiyOpen={setDiyOpen}
                        isScene={isScene}
                        previewRotation={previewRotation}
                        finishRotation={finishRotation}
                        cancelRotation={cancelRotation}
                        rotate={rotate}
                      />
                    )}
                    {selected.type === "walls" && (
                      <WallFields
                        item={item}
                        index={selected.index}
                        document={document}
                        patch={patchFields}
                        renderNumber={renderNumber}
                        draft={draft}
                        replaceArchitecture={replaceArchitecture}
                        commitParameter={commitParameter}
                        setError={setError}
                        wallSide={wallSide}
                        setWallSide={setWallSide}
                        surfaceClipboard={surfaceClipboard}
                        setSurfaceClipboard={setSurfaceClipboard}
                        onCalibrate={(next) => {
                          if (busy || drawing || sceneDrag.current) return false;
                          draft.commit(next, false);
                          return true;
                        }}
                        addOpening={addOpening}
                      />
                    )}
                    {selected.type === "rooms" && (
                      <RoomFields
                        item={item}
                        index={selected.index}
                        document={document}
                        patch={patchFields}
                        draft={draft}
                        setLibraryOpen={setLibraryOpen}
                        surfaceClipboard={surfaceClipboard}
                        setSurfaceClipboard={setSurfaceClipboard}
                        splitAxis={splitAxis}
                        setSplitAxis={setSplitAxis}
                        splitAt={splitAt}
                        setSplitAt={setSplitAt}
                        setError={setError}
                      />
                    )}
                    {selected.type === "openings" && (
                      <OpeningFields
                        item={item}
                        document={document}
                        patch={patchFields}
                        renderNumber={renderNumber}
                        replaceArchitecture={replaceArchitecture}
                        openingChoices={openingChoices}
                        setWallId={setWallId}
                        labelFor={labelFor}
                      />
                    )}
                    {selected.type !== "outline" && (
                      <>
                        <details className="inspector-group">
                          <summary>精确微移</summary>
                          <label className="edit-label">
                            移动步长
                            <select
                              aria-label="精确微移步长"
                              value={step}
                              onChange={(e) => setStep(Number(e.target.value))}
                            >
                              <option value={0.1}>10 厘米</option>
                              <option value={0.05}>5 厘米</option>
                              <option value={0.01}>1 厘米</option>
                            </select>
                          </label>
                          <div className="nudge-pad">
                            <span>微移 {Math.round(step * 100)} cm</span>
                            <button
                              aria-label="向左微移"
                              onClick={() => move(-step, 0)}
                            >
                              <ArrowLeft size={14} />
                            </button>
                            <button
                              aria-label="向上微移"
                              onClick={() => move(0, -step)}
                            >
                              <ArrowUp size={14} />
                            </button>
                            <button
                              aria-label="向下微移"
                              onClick={() => move(0, step)}
                            >
                              <ArrowDown size={14} />
                            </button>
                            <button
                              aria-label="向右微移"
                              onClick={() => move(step, 0)}
                            >
                              <ArrowRight size={14} />
                            </button>
                          </div>
                        </details>
                        <div className="edit-delete-row">
                          {selected.type === "furniture" && (
                            <button
                              onClick={() => {
                                if (document.furniture.items.length >= 90)
                                  return;
                                const next = clone(document);
                                next.furniture.items.push({
                                  ...item,
                                  x: round(item.x + step),
                                  y: round(item.y + step),
                                });
                                draft.commit(next);
                                select(
                                  "furniture",
                                  next.furniture.items.length - 1,
                                );
                              }}
                            >
                              <Copy size={14} />
                              复制家具
                            </button>
                          )}
                          <button className="delete-object" onClick={remove}>
                            <Trash2 size={14} />
                            {selected.type === "walls"
                              ? "删除墙体及附着对象"
                              : selected.type === "rooms"
                                ? "删除空间及地板"
                                : "删除选中对象"}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}
                {item && ["rooms", "walls"].includes(selected?.type) && (
                  <LocalReview
                    key={`${selected.type}:${item.id}`}
                    job={job}
                    document={draft.document}
                    selected={selected}
                    onApply={(next) => draft.commit(next, false)}
                    onLocate={(type, id) => {
                      const index = objects(document, type).findIndex(
                        (x) => x.id === id,
                      );
                      if (index >= 0) {
                        locate(type, index);
                      } else {
                        setError("该对象已不存在，请重新检查当前设计。");
                      }
                    }}
                  />
                )}
              </fieldset>
              {item && selected?.type === "furniture" && !reviewing && (
                <fieldset disabled={busy || !!drawing || item.edit_locked}>
                  <FurnitureAiEdit
                    key={item.edit_id}
                    job={job}
                    document={draft.document}
                    item={item}
                    onPreview={setAiPreview}
                    onApply={commitParameter}
                  />
                </fieldset>
              )}
              {!placement && (
                <PresentationLayers
                  document={draft.document}
                  disabled={busy || !!drawing || !!aiPreview}
                  onChange={commitParameter}
                />
              )}
            </aside>
          </LiveParameterContext.Provider>
        </div>
        {pendingDelete && (
          <div className="edit-delete-confirm" role="alert">
            <div>
              <strong>删除{selectedName}？</strong>
              <p>
                {pendingDelete.type === "walls"
                  ? `将同时删除 ${document.layout.openings.filter((o) => o.wall_id === item?.id).length} 个附着的门、窗户或通道。`
                  : pendingDelete.type === "rooms"
                    ? `将删除该空间及地板；关联 ${document.furniture.items.filter((f) => f.room_id === item?.id).length} 件家具。`
                    : "删除后可通过撤销恢复。"}
              </p>
              {pendingDelete.type === "rooms" && (
                <label>
                  <input
                    type="checkbox"
                    checked={deleteFurniture}
                    onChange={(e) => setDeleteFurniture(e.target.checked)}
                  />
                  同时删除该空间的家具（否则尝试归入其他空间）
                </label>
              )}
            </div>
            <button disabled={busy} onClick={confirmRemove}>
              确认删除
            </button>
            <button disabled={busy} onClick={() => setPendingDelete(null)}>
              取消
            </button>
          </div>
        )}
        <div className="edit-feedback">
          {draft.constraintError && <p role="alert">{draft.constraintError}</p>}
          <DimensionStatus layout={document.layout} />
          <div
            className={`edit-check-summary ${hasFeedback ? "has-problems" : "is-clear"}`}
            role="status"
          >
            {hasFeedback ? <AlertTriangle size={15} /> : <Check size={15} />}
            <p
              title={
                validationOpen ? undefined : error || draft.storageError || ""
              }
            >
              {validationOpen && hasFeedback
                ? issues.length
                  ? "布局检查详情 · 请先修正问题"
                  : "布局检查详情 · 建议不影响保存"
                : error ||
                  draft.storageError ||
                  (issues.length
                    ? `${issues.length} 处布局问题，请调整后保存`
                    : adviceCount
                      ? `${adviceCount} 项布局建议，可继续保存`
                      : serverCheck.status === "checking"
                        ? "基础检查通过 · 正在检查碰撞与通行"
                        : serverCheck.status === "done"
                          ? serverCheck.issues.length
                            ? `${serverCheck.issues.length} 项设计建议`
                            : "几何与通行检查通过"
                          : "基础检查通过")}
            </p>
            <button
              type="button"
              aria-label={validationOpen ? "收起布局问题" : "查看布局问题"}
              aria-expanded={validationOpen && hasFeedback}
              aria-controls={`edit-feedback-${job.id}`}
              disabled={!hasFeedback}
              onClick={() => setValidationOpen((value) => !value)}
            >
              {validationOpen && hasFeedback ? "收起详情" : "查看详情"}
            </button>
          </div>
          {hasFeedback && validationOpen && (
            <div
              className="edit-issues"
              role="region"
              aria-label="布局检查详情"
              id={`edit-feedback-${job.id}`}
            >
              <div>
                {detailError && <p>{detailError}</p>}
                {draft.storageError && (
                  <div>
                    <p>{draft.storageError}</p>
                    {draft.restoreConflict && (
                      <div>
                        <button onClick={() => draft.resolveRestore(true)}>
                          保留本地修改并同步
                        </button>
                        <button onClick={() => draft.resolveRestore(false)}>
                          使用服务端草稿
                        </button>
                        <small>选择前会备份两份草稿，避免丢失修改。</small>
                      </div>
                    )}
                    <button
                      onClick={() => {
                        const blob = new Blob(
                          [JSON.stringify(draft.document, null, 2)],
                          { type: "application/json" },
                        );
                        const url = URL.createObjectURL(blob);
                        const a = globalThis.document.createElement("a");
                        a.href = url;
                        a.download = "人工设计草稿备份.json";
                        a.click();
                        setTimeout(() => URL.revokeObjectURL(url), 1000);
                      }}
                    >
                      备份当前草稿
                    </button>
                    <button onClick={draft.reload}>读取后端最新草稿</button>
                  </div>
                )}
                {issues.slice(0, 5).map((issue, index) => (
                  <button
                    key={index}
                    onClick={() => locate(issue.type, issue.index)}
                  >
                    {issue.text} <span>定位 ↗</span>
                  </button>
                ))}
                {preparePreviewDocument(document).adjustments.map((change) => (
                  <div
                    className="opening-height-fix"
                    key={`height-${change.index}`}
                  >
                    <small>
                      {change.label} 的预览已按墙高显示，原始尺寸未修改。
                    </small>
                    <button
                      type="button"
                      disabled={busy || change.locked}
                      title={
                        change.locked
                          ? "该对象已锁定，请先解锁"
                          : "修正尺寸，可撤销"
                      }
                      onClick={() => {
                        try {
                          commitParameter(
                            applyOpeningHeightFix(draft.document, change.index),
                          );
                        } catch (e) {
                          setError(e.message);
                        }
                      }}
                    >
                      按墙高修正{change.label}
                    </button>
                  </div>
                ))}
                {issues.length > 5 && (
                  <p>另有 {issues.length - 5} 处问题，调整后会继续提示。</p>
                )}
                {adviceCount > 0 && (
                  <p>
                    以下为布局建议，不影响保存和生成三维，可按需要继续调整。
                  </p>
                )}
                {placementWarnings.slice(0, 5).map((issue, index) => (
                  <button
                    key={`advice-${index}`}
                    onClick={() => locate(issue.type, issue.index)}
                  >
                    建议：{issue.text} <span>定位 ↗</span>
                  </button>
                ))}
                {placementWarnings.length > 5 && (
                  <p>另有 {placementWarnings.length - 5} 项淋浴布局建议。</p>
                )}
                {feedbackSuggestions.slice(0, 8).map((issue, index) =>
                  issue.type && Number.isInteger(issue.index) ? (
                    <button
                      key={`server-${index}`}
                      onClick={() => locate(issue.type, issue.index)}
                    >
                      建议：{issue.text} <span>定位 ↗</span>
                    </button>
                  ) : (
                    <p key={`server-${index}`}>建议：{issue.text}</p>
                  ),
                )}
                {feedbackSuggestions.length > 8 && (
                  <p>
                    另有 {feedbackSuggestions.length - 8}{" "}
                    项建议，调整后继续检查。
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
        <EditorSaveBar
          returnToRoam={!!onLayoutSaved}
          proposalPreview={!!aiPreview}
          error={error}
          completion={completion}
          draft={draft}
          reviewing={reviewing}
          busy={busy}
          name={name}
          onNameChange={(value) => {
            nameEdited.current = true;
            setName(value);
          }}
          issues={issues}
          drawing={drawing}
          pendingDelete={pendingDelete}
          openingKind={openingKind}
          placement={placement || architecturePlacement}
          save={save}
          onPreview={returnToPreview}
        />
      </div>
  );
}

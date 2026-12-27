import { useEditorPlacement } from "./useEditorPlacement.js";
import { useEditorShortcuts } from "./useEditorShortcuts.js";
import FurniturePlacementBar from "./FurniturePlacementBar.jsx";
import { applySurface } from "./applySurface.js";
import { useEditorValidation } from "./useEditorValidation.js";
import { followAttachments } from "./attachments.js";
import { placementInspector } from "./placementFeedback.js";
import ProgressBoundary, {
  useBoundaryLoad,
} from "../components/ProgressBoundary.jsx";
import OperationStatus from "../components/OperationStatus.jsx";
import EditorSaveBar from "./EditorSaveBar.jsx";
import { useEditorSave } from "./useEditorSave.js";
import "./editorWorkspace.css";
import "./editorPolish.css";
import { lazy, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { useEditorTransforms } from "./useEditorTransforms.js";
import LivePreview from "./LivePreview.jsx";
import { usesWhiteModel } from "../projects.js";
import { objectFocusBounds } from "./objectFocus.js";
import { planOrigin } from "./liveModel.js";
import { lockedChange } from "./objectIdentity.js";
import {
  readContext,
  writeContext,
  useUrlContext,
} from "../hooks/urlContext.js";
import AssetLibrary from "../library/AssetLibrary.jsx";
import {
  applyArchitecture,
  architectureSelection,
  openingReference,
} from "../library/architectureCatalog.js";
import ArchitecturePlacementBar from "./ArchitecturePlacementBar.jsx";
import { updatePlacedDesign, placedDesign } from "../diy/design.js";
import { validateOpening } from "./openingPlacement.js";
import { useEditDraft } from "./useEditDraft.js";
import { applySurfaceDraft } from "../materials/assignments.js";
import { usePlanNavigation } from "./usePlanNavigation.js";
import { fitOutline } from "./autoOutline.js";
import {
  clone,
  reconcileFurnitureRoom,
  round,
  bounds,
  center,
  polygonArea,
  wallLength,
  problems,
  furnitureNames,
  toolFor,
  removeObject,
  simplePolygon,
  overlapArea,
} from "./geometry.js";
import { objects, duplicateFurnitureNames, labelFor } from "./editorObjects.js";
import { EditorToolbar } from "./EditorToolbar.jsx";
import { EditorObjectPanel } from "./EditorObjectPanel.jsx";
import { PlanCanvas } from "./PlanCanvas.jsx";
import { EditorInspector } from "./EditorInspector.jsx";
import { EditorFeedback } from "./EditorFeedback.jsx";

const DiyStudio = lazy(() => import("../diy/DiyStudio.jsx"));
const SurfaceStudio = lazy(() => import("../diy/SurfaceStudio.jsx"));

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
  const sourceUrl =
    job.source_url || `/api/jobs/${job.id}/artifacts/source.png`;

  const [editorView, setEditorView] = useUrlContext(
    "editorView",
    "plan",
    isActive,
  );
  const isScene = editorView === "scene";
  const [libraryOpen, setLibraryOpen] = useState(false);
  const consumedPlacement = useRef(null);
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
    [selected, setSelected] = useState(designMode || reviewing ? {type:initialTool,index:0} : null);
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
  const [preview, setPreview] = useState(null);
  const [aiPreview, setAiPreview] = useState(null);
  const [error, setError] = useState("");
  const [furnitureKind, setFurnitureKind] = useState("chair");
  const [lightKind, setLightKind] = useState("bulb");
  const [wallSide, setWallSide] = useState("both");
  const [query, setQuery] = useState("");
  useEffect(() => {
    setQuery("");
  }, [tool]);
  const [wallId, setWallId] = useState("");
  const [pickingWall, setPickingWall] = useState(false);
  const [openingKind, setOpeningKind] = useState(null);
  const [openingSequence, setOpeningSequence] = useState(0);
  const [openingPreview, setOpeningPreview] = useState(null);
  const [openingAnchor, setOpeningAnchor] = useState(null);
  const cancelOpening = () => {
    setPickingWall(false);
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
    if (!isActive) drag.current = null;
  }, [isActive]);
  useEffect(() => {
    drag.current = null;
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
    root = useRef(null);
  const planBounds = useMemo(
    () => (draft.document ? bounds(draft.document.layout) : null),
    [draft.document?.layout],
  );
  const navigation = usePlanNavigation(
    svg,
    planBounds,
    isActive && !isScene,
    () => !drag.current,
  );
  const document = useMemo(() => {
    if (!preview || !draft.document) return aiPreview || draft.document;
    try {
      return followAttachments(draft.document, preview);
    } catch {
      return draft.document;
    } // 无效联动由提交入口报告，不让预览崩溃。
  }, [preview, aiPreview, draft.document]);
  const duplicates = useMemo(
    () => duplicateFurnitureNames(document?.furniture.items || []),
    [document?.furniture.items],
  );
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
  const placementTools = useEditorPlacement({
    root,
    document: draft.document,
    preferredRoomId: item?.room_id || (selected?.type === "rooms" ? item?.id : null),
    isActive, jobId: job.id, editorView, designMode, tool, setError,
    onBegin(nextTool, view) {
      cancelOpening();
      setDrawing(null);
      setPickingWall(false);
      setPendingDelete(null);
      navigation.setPanMode(false);
      setSelected(null);
      setMulti([]);
      setTool(nextTool);
      setPreview(null);
      setError("");
      if (nextTool !== "furniture") setSidebarTab("objects");
      if (view) setEditorView(view);
    },
    onPlace: commitPlacement,
  });
  const {
    placement, placementResult, architecturePlacement, architectureResult,
    preset: activePreset, cancelPlacement, startPlacement, beginArchitecturePlacement,
  } = placementTools;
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
  const {
    busy, name, setName, action, returnAction, completion, save, returnToPreview,
  } = useEditorSave({
    job, projects, draft, isActive, root, onClose, onLayoutSaved, setError,
    issues, drawing, pendingDelete, openingKind,
    placement: placement || architecturePlacement,
    proposalPreview: !!aiPreview,
  });
  const openingTool = ["openings", "passages"].includes(tool);
  const targetWallId = document?.layout.walls.some((wall) => wall.id === wallId)
    ? wallId
    : document?.layout.walls[0]?.id || "";
  useEffect(() => {
    setPickingWall(false);
  }, [tool]);
  const overlapKey = issues.filter(i => i.code === "room_overlap").map(i => i.text).join("|");
  useEffect(() => {
    if (overlapKey) setValidationOpen(true);
  }, [overlapKey]);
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
    if (type !== "furniture") setMulti([]);
    cancelPlacement();
    setFocusRequest(null);
    setSidebarTab("objects");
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
  function commitPlacement({document: next, selection}) {
    if (busy) return false;
    const {type, index} = selection;
    if (type === "furniture") draft.commit(next);
    else if (commitParameter(next) !== true) return false;
    const object = objects(next, type)[index];
    select(type, index, object);
    if (type !== "furniture") {
      setFocusRequest({
        ...selection,
        id: object.edit_id || object.id,
        token: ++focusSerial.current,
      });
    }
    return true;
  }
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
  function applyBoundary(source, request) {
    if (request.placement || request.lightPreset) {
      beginArchitecturePlacement(request);
      return;
    }
    const { wallId, configuration } = request;
    const next = applyArchitecture(source, wallId, configuration);
    const result = commitParameter(next);
    if (result !== true)
      throw Error(typeof result === "string" ? result : "请先完成当前编辑。");
    const target = architectureSelection(source, next, wallId, configuration);
    setTool(toolFor(target.type, objects(next, target.type)[target.index]));
    setSelected(target);
    if (request.view) setEditorView(request.view);
  }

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
      applyBoundary(document, { wallId, configuration });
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
      applyBoundary(draft.document, boundaryRequest);
    } catch (e) {
      setError(e.message);
    }
    onBoundaryConsumed?.();
  }, [boundaryRequest, draft.document]);
  const active = (type, index) =>
    (selected?.type === type && selected.index === index) ||
    (type === "furniture" && multi.includes(index));
  const canSelect = (type) => designMode
    ? type === "walls" || type === "rooms"
    : !reviewing || !["lights", "furniture"].includes(type);
  const clearSelection = () => {
    setSelected(null);
    setMulti([]);
    setFocusRequest(null);
    setPendingDelete(null);
  };
  const selectFromCanvas = (target) => {
    if (!target) return clearSelection();
    const {type,index} = target;
    if(!canSelect(type)) return;
    setQuery("");
    if(type === "furniture"){
      const group = document.furniture.items[index]?.edit_group;
      setMulti(group ? document.furniture.items.flatMap((f,i)=>f.edit_group === group ? [i] : []) : []);
    }
    select(type,index);
  };
  const selection = {
    canSelect, clearSelection, selectFromCanvas,
    tool,
    selected,
    item,
    active,
    select,
    locate,
    multi,
    setMulti,
    locked,
  };
  const transform = useEditorTransforms({
    draft,
    selection,
    disabled: !!(busy || drawing || placement || architecturePlacement || aiPreview || pickingWall),
    isActive, editorView, commitParameter, setPreview, setError,
  });
  const { sceneDrag } = transform;
  const applyHistory = (redo, steps = 1) => {
    if (redo ? !draft.canRedo : !draft.canUndo) return;
    drag.current = null;
    sceneDrag.current = null;
    transform.cancelRotation();
    cancelPlacement();
    setDrawing(null);
    setPendingDelete(null);
    setPickingWall(false);
    cancelOpening();
    setMulti([]);
    setSelected(null);
    if (redo) draft.redo();
    else draft.undo(steps);
    setPreview(null);
    setAiPreview(null);
    setError("");
  };
  useEditorShortcuts(
    isActive && !libraryOpen && !diyOpen && !busy && !!draft.document,
    placementTools,
    applyHistory,
    () => {
      if (validationOpen || aiPreview || sceneDrag.current || drag.current) return;
      if (pendingDelete) return setPendingDelete(null);
      if (drawing) return setDrawing(null);
      if (pickingWall || openingKind) return cancelOpening();
      if (navigation.panMode) return navigation.setPanMode(false);
      clearSelection();
    },
  );

  const placeFromLibrary = (template) => {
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
      placeFromLibrary(placementRequest.template);
    } catch (e) {
      setError(e.message);
    }
    onPlacementConsumed?.();
  }, [placementRequest, draft.document]);
  const applyDiy = (design, { preserveSize = true } = {}) => {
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
    cancelPlacement();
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
    cancelPlacement();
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
          {reviewing
            ? "返回结构核对"
            : onLayoutSaved
              ? "返回漫游"
              : "返回三维预览"}
        </button>
      </div>
    );

  const openingChoices =
    tool === "passages"
      ? { passage: "开放通道" }
      : { door: "门", window: "窗户" };

  const selectedName = item
    ? labelFor(item, selected.type, selected.index, duplicates)
    : "选择一个对象";
  const changeTool = (id) => {
    cancelPlacement();
    setTool(id);
    setMulti([]);
    if (designMode) onDesignModeChange?.(id === "walls" ? "walls" : "floor");
    setDrawing(null);
    setPendingDelete(null);
    cancelOpening();
    setError("");
    if (selected?.type === "walls" && item && ["openings","passages"].includes(id)) {
      setWallId(item.id);
    }
    if (tool !== id) clearSelection();
  };
  const resetDesign = () => {
    setPreview(null);
    setAiPreview(null);
    setDrawing(null);
    setPendingDelete(null);
    cancelOpening();
    setSelected(null);
    setMulti([]);
    cancelPlacement();
    draft.reset();
    setError("");
  };
  const previewDisabled =
    busy ||
    !!(
      drawing ||
      pendingDelete ||
      openingKind ||
      placement ||
      architecturePlacement ||
      aiPreview
    );

  const openings = {
    pickingWall,
    setPickingWall,
    openingKind,
    openingPreview,
    setOpeningPreview,
    cancelOpening,
    openingTool,
    targetWallId,
    chooseOpeningWall,
    openingChoices,
    openingSequence,
    openingAnchor,
    addOpening,
    commitOpening,
    setWallId,
  };
  const drawingTools = { drawing, setDrawing, startDrawing, finishDrawing };
  const surfaces = {
    wallSide,
    setWallSide,
    surfaceClipboard,
    setSurfaceClipboard,
    splitAxis,
    setSplitAxis,
    splitAt,
    setSplitAt,
  };
  const libraryTools = {
    setLibraryOpen,
    setDiyOpen,
    startPlacement,
    beginArchitecturePlacement,
    replaceArchitecture,
  };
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
          applyBoundary(document, request);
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
        onPlace={placeFromLibrary}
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
          onUse={applyDiy}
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
      whiteModel={usesWhiteModel(job)}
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
      onPlacementMove={placementTools.movePlacement}
      onPlacementConfirm={placementTools.confirmPlacement}
      active={isActive}
      busy={busy || !!aiPreview || !!drawing || pickingWall}
      selected={selected}
      selectionType={tool}
      onRotate={transform.rotate}
      onRotationPreview={transform.previewRotation}
      onRotationFinish={transform.finishRotation}
      onRotationCancel={transform.cancelRotation}
      jobId={job.id}
      canSelect={pickingWall ? (type)=>type === "walls" : canSelect}
      onSelect={(target) => {
        if (busy || aiPreview || drawing || placement || architecturePlacement) return;
        if (!target) {
          if (!pickingWall) clearSelection();
          return;
        }
        const {type,index}=target;
        if (pickingWall) {
          if (type === "walls")
            chooseOpeningWall(document.layout.walls[index].id);
          return;
        }
        selectFromCanvas(target);
      }}
      onGesture={transform.onGesture}
    />
  );
  return (
    <div
      className={`manual-editor editor-view-${editorView}${focusCanvas ? " canvas-focused" : ""}`}
      ref={root}
      onPointerDownCapture={(event) => {
        // Both canvases cancel native pointer focus. Commit the pending dimension
        // before their pointer-up handlers read the placement configuration.
        if (!architecturePlacement || event.target.closest(".architecture-placement-bar")) return;
        const field = event.currentTarget.querySelector(".architecture-placement-bar input:focus");
        field?.blur();
      }}
    >
      {architecturePlacement && (
        <ArchitecturePlacementBar
          key={architecturePlacement.configuration.preset_id ?? architecturePlacement.configuration.light_kind}
          placement={architecturePlacement}
          result={architectureResult}
          busy={busy}
          onChange={placementTools.changePlacement}
          onConfirm={placementTools.confirmPlacement}
          onCancel={cancelPlacement}
        />
      )}
      {placement && (
        <FurniturePlacementBar placementTools={placementTools} rooms={document.layout.rooms} busy={busy} />
      )}
      <EditorToolbar
        designMode={designMode}
        focusCanvas={focusCanvas}
        setFocusCanvas={setFocusCanvas}
        compareSource={compareSource}
        setCompareSource={setCompareSource}
        setSourceLoadFailed={setSourceLoadFailed}
        editorView={editorView}
        setEditorView={setEditorView}
        isScene={isScene}
        reviewing={reviewing}
        draft={draft}
        tool={tool}
        busy={busy}
        applyHistory={applyHistory}
        save={save}
        returnAction={returnAction}
        returnToPreview={returnToPreview}
        changeTool={changeTool}
        resetDesign={resetDesign}
        previewDisabled={previewDisabled}
      />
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
        <EditorObjectPanel
          sidebarTab={sidebarTab}
          setSidebarTab={setSidebarTab}
          isScene={isScene}
          cancelPlacement={cancelPlacement}
          draft={draft}
          busy={busy}
          furnitureKind={furnitureKind}
          setFurnitureKind={setFurnitureKind}
          lightKind={lightKind}
          setLightKind={setLightKind}
          query={query}
          setQuery={setQuery}
          navigation={navigation}
          document={document}
          addFurniture={addFurniture}
          toggleAboveCanvas={toggleAboveCanvas}
          lightVisibilityToggle={lightVisibilityToggle}
          duplicates={duplicates}
          selection={selection}
          openings={openings}
          drawingTools={drawingTools}
          libraryTools={libraryTools}
        />
        {isScene ? (
          sceneCanvas
        ) : (
          <PlanCanvas
            issues={issues}
            job={job}
            compareSource={compareSource}
            sourceLoadFailed={sourceLoadFailed}
            setSourceLoadFailed={setSourceLoadFailed}
            sourceUrl={sourceUrl}
            draft={draft}
            setPreview={setPreview}
            aiPreview={aiPreview}
            busy={busy}
            setError={setError}
            setPendingDelete={setPendingDelete}
            svg={svg}
            drag={drag}
            navigation={navigation}
            document={document}
            movementFeedback={movementFeedback}
            planBounds={planBounds}
            selection={selection}
            openings={openings}
            placementTools={placementTools}
            transform={transform}
            drawingTools={drawingTools}
          />
        )}
        <EditorInspector
          job={job}
          editorView={editorView}
          isScene={isScene}
          reviewing={reviewing}
          draft={draft}
          toggleLock={toggleLock}
          aiPreview={aiPreview}
          setAiPreview={setAiPreview}
          busy={busy}
          setError={setError}
          sceneDrag={sceneDrag}
          document={document}
          commitParameter={commitParameter}
          patchFields={patchFields}
          remove={remove}
          selectedName={selectedName}
          selection={selection}
          openings={openings}
          placementTools={placementTools}
          transform={transform}
          drawingTools={drawingTools}
          surfaces={surfaces}
          libraryTools={libraryTools}
        />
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
      <EditorFeedback
        applyHistory={applyHistory}
        resetDesign={resetDesign}
        editing={!!(preview || aiPreview || drawing || placement || architecturePlacement)}
        job={job}
        draft={draft}
        busy={busy}
        error={error}
        setError={setError}
        validationOpen={validationOpen}
        setValidationOpen={setValidationOpen}
        document={document}
        issues={issues}
        placementWarnings={placementWarnings}
        serverCheck={serverCheck}
        hasFeedback={hasFeedback}
        detailError={detailError}
        feedbackSuggestions={feedbackSuggestions}
        adviceCount={adviceCount}
        locate={locate}
        commitParameter={commitParameter}
      />
      <EditorSaveBar
        action={action}
        proposalPreview={!!aiPreview}
        error={error}
        completion={completion}
        draft={draft}
        reviewing={reviewing}
        busy={busy}
        name={name}
        onNameChange={setName}
        save={save}
        onPreview={returnToPreview}
      />
    </div>
  );
}

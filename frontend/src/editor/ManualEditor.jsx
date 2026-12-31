import { useEditorRequest } from "./useEditorRequest.js";
import { useEditorOpenings } from "./useEditorOpenings.js";
import { drawStructure } from "./drawStructure.js";
import { furnitureTemplate } from "./furnitureDefaults.js";
import { withinFurnitureLimits } from "./placementRules.js";
import { displayApiError } from "../apiErrors.js";
import { useTranslation } from "react-i18next";
import { useEditorPlacement } from "./useEditorPlacement.js";
import { useEditorShortcuts } from "./useEditorShortcuts.js";
import FurniturePlacementBar from "./FurniturePlacementBar.jsx";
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
import { useEditorFocus } from "./useEditorFocus.js";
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
import { useEditDraft } from "./useEditDraft.js";
import { usePlanNavigation } from "./usePlanNavigation.js";
import { fitOutline } from "./autoOutline.js";
import {
  clone,
  reconcileFurnitureRoom,
  round,
  bounds,
  center,
  firstNewProblem,
  problemKey,
  problems,
  toolFor,
  removeObject,
} from "./geometry.js";
import {
  currentDeleteTarget,
  currentDiyIndex,
  objects,
  duplicateFurnitureNames,
  labelFor,
} from "./editorObjects.js";
import { EditorToolbar } from "./EditorToolbar.jsx";
import { EditorObjectPanel } from "./EditorObjectPanel.jsx";
import { PlanCanvas } from "./PlanCanvas.jsx";
import { EditorInspector } from "./EditorInspector.jsx";
import { EditorFeedback } from "./EditorFeedback.jsx";

const DiyStudio = lazy(() => import("../diy/DiyStudio.jsx"));
const SurfaceStudio = lazy(() => import("../diy/SurfaceStudio.jsx"));

export default function ManualEditor(props) {
  const { t } = useTranslation();
  const [entry, setEntry] = useState({ loading: true, error: "" });
  const managed = useBoundaryLoad(
    entry.loading,
    t("live.preparingDesignEditor"),
    entry.error,
  );
  return (
    <>
      <OperationStatus
        active={entry.loading && !managed}
        failed={!!entry.error}
        label={t("live.preparingDesignEditor")}
        successLabel={t("live.designEditorReady")}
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
  pendingEdit,
  onArchitectureContext,
  designMode = null,
  onDesignModeChange,
}) {
  const { t } = useTranslation();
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
  const initialTool =
    designMode === "floor"
      ? "rooms"
      : designMode === "walls" || reviewing
        ? "walls"
        : "furniture";
  const [tool, setTool] = useState(initialTool),
    [selected, setSelected] = useState(
      designMode || reviewing ? { type: initialTool, index: 0 } : null,
    );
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
      const [type, ...parts] = linkedObject.current.split(":");
      const id = parts.join(":");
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
    cancelOpening();
  }, [designMode]);
  const [preview, setPreview] = useState(null);
  const [aiPreview, setAiPreview] = useState(null);
  const [errorState, setError] = useState("");
  const error = displayApiError(errorState, t);
  const [furnitureKind, setFurnitureKind] = useState("chair");
  const [lightKind, setLightKind] = useState("bulb");
  const [wallSide, setWallSide] = useState("both");
  const [query, setQuery] = useState("");
  useEffect(() => {
    setQuery("");
  }, [tool]);
  const openings = useEditorOpenings({
    layout: draft.document?.layout,
    tool,
    setError,
    setSelected,
    onBegin(nextTool) {
      cancelPlacement();
      setDrawing(null);
      setPendingDelete(null);
      setTool(nextTool);
    },
    onAdd(opening) {
      if (busy) return;
      const next = clone(draft.document);
      next.layout.openings.push(opening);
      draft.commit(next);
      select("openings", next.layout.openings.length - 1, opening);
    },
  });
  const { pickingWall, openingKind, cancelOpening, setWallId, chooseOpeningWall } = openings;
  const [validationOpen, setValidationOpen] = useState(false);
  const [drawing, setDrawing] = useState(null),
    [deleteRequest, setPendingDelete] = useState(null);
  const pendingDelete = currentDeleteTarget(draft.document, deleteRequest);
  const [deleteFurniture, setDeleteFurniture] = useState(false),
    [splitAxis, setSplitAxis] = useState("x"),
    [splitAt, setSplitAt] = useState(0);
  useEffect(() => {
    if (deleteRequest && !pendingDelete) {
      setPendingDelete(null);
      setSelected(null);
      setMulti([]);
    }
  }, [deleteRequest, pendingDelete]);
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
    cancelOpening();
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
    [document?.furniture.items, t],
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
    preferredRoomId:
      item?.room_id || (selected?.type === "rooms" ? item?.id : null),
    isActive,
    jobId: job.id,
    editorView,
    designMode,
    tool,
    setError,
    onBegin(nextTool, view) {
      cancelOpening();
      setDrawing(null);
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
    placement,
    placementResult,
    architecturePlacement,
    architectureResult,
    preset: activePreset,
    cancelPlacement,
    startPlacement,
    beginArchitecturePlacement,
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
    busy,
    name,
    setName,
    action,
    returnAction,
    completion,
    save,
    returnToPreview,
  } = useEditorSave({
    job,
    projects,
    draft,
    isActive,
    root,
    onClose,
    onLayoutSaved,
    setError,
    issues,
    drawing,
    pendingDelete,
    openingKind,
    placement: placement || architecturePlacement,
    proposalPreview: !!aiPreview,
  });
  const overlapKey = issues
    .filter((i) => i.code === "room_overlap")
    .map(problemKey)
    .join("|");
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
  const { focusRequest, focusObject, clearFocus } = useEditorFocus({
    isActive, isScene, root, svg, navigation,
  });
  const select = (type, index, object) => {
    if (type !== "furniture") setMulti([]);
    cancelPlacement();
    clearFocus();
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
      setError({ localKey: "live.objectNoLongerExistsCheckThe" });
      return;
    }
    select(type, index);
    setQuery("");
    setFocusCanvas(false);
    setValidationOpen(false);
    setMulti([]);
    focusObject({ type, index }, object, document);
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
      setError(e);
      return e.message;
    }
    const issue = isScene && firstNewProblem(issues, problems(fitted));
    const message = lockedChange(draft.document, fitted) || issue?.text;
    if (message) {
      setError(message);
      return message;
    }
    draft.commit(fitted);
    setError("");
    return true;
  };
  function commitPlacement({ document: next, selection }) {
    if (busy) return false;
    const { type, index } = selection;
    if (type === "furniture") draft.commit(next);
    else if (commitParameter(next) !== true) return false;
    const object = objects(next, type)[index];
    select(type, index, object);
    if (type !== "furniture") focusObject(selection, object);
    return true;
  }
  const patchFields = (fields) => {
    if (busy || !item || locked.includes(`${selected.type}:${selected.index}`))
      return false;
    const next = clone(draft.document);
    const target = objects(next, selected.type)[selected.index];
    Object.assign(target, fields);
    if (selected.type === "rooms" && "kind" in fields)
      delete next.layout.room_uses?.[target.id];
    if (
      selected.type === "furniture" &&
      ["x", "y", "width", "depth"].some((key) => key in fields)
    )
      reconcileFurnitureRoom(next, target);
    return commitParameter(next);
  };
  function applyBoundary(source, request) {
    if (request.placement || request.lightPreset) {
      beginArchitecturePlacement(request);
      return;
    }
    const { wallId, configuration } = request;
    const next = applyArchitecture(source, wallId, configuration);
    const result = commitParameter(next);
    if (result !== true)
      throw Error(
        typeof result === "string"
          ? result
          : t("live.finishTheCurrentEditFirst"),
      );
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
      setError(e);
    }
  };
  const active = (type, index) =>
    (selected?.type === type && selected.index === index) ||
    (type === "furniture" && multi.includes(index));
  const canSelect = (type) =>
    designMode
      ? type === "walls" || type === "rooms"
      : !reviewing || !["lights", "furniture"].includes(type);
  const clearSelection = () => {
    setSelected(null);
    setMulti([]);
    clearFocus();
    setPendingDelete(null);
  };
  const selectFromCanvas = (target) => {
    if (!target) return clearSelection();
    const { type, index } = target;
    if (!canSelect(type)) return;
    setQuery("");
    if (type === "furniture") {
      const group = document.furniture.items[index]?.edit_group;
      setMulti(
        group
          ? document.furniture.items.flatMap((f, i) =>
              f.edit_group === group ? [i] : [],
            )
          : [],
      );
    }
    select(type, index);
  };
  const selection = {
    canSelect,
    clearSelection,
    selectFromCanvas,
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
    disabled: !!(
      busy ||
      drawing ||
      placement ||
      architecturePlacement ||
      aiPreview ||
      pickingWall
    ),
    isActive,
    editorView,
    commitParameter,
    setPreview,
    setError,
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
      if (validationOpen || aiPreview || sceneDrag.current || drag.current)
        return;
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
  useEditorRequest({
    pendingEdit,
    active: isActive,
    draft,
    setError,
    applyBoundary,
    placeFromLibrary,
    onSurfaceSelected(selection, side) {
      setTool(selection.type);
      setSelected(selection);
      if (side) setWallSide(side);
      setSidebarTab("objects");
    },
  });
  const applyDiy = (design, { preserveSize = true } = {}) => {
    if (diyOpen.mode !== "edit") {
      startPlacement(placedDesign(design, { x: 0, y: 0 }, ""));
      setDiyOpen(null);
      return;
    }
    const next = clone(draft.document);
    const index = currentDiyIndex(next, diyOpen.item);
    const target = next.furniture.items[index];
    Object.assign(target, updatePlacedDesign(target, design, preserveSize));
    reconcileFurnitureRoom(next, target);
    if (!withinFurnitureLimits(next.furniture.items))
      throw Error(t("live.layoutPartLimit"));
    const result = commitParameter(next);
    if (result !== true)
      throw Error(typeof result === "string" ? result : t("live.finishTheCurrentEditFirst"));
    setSelected({ type: "furniture", index });
  };
  const addFurniture = () => {
    try {
      startPlacement(furnitureTemplate(furnitureKind));
    } catch (e) {
      setError(e);
    }
  };
  const remove = () => {
    if (!item || busy || locked.includes(`${selected.type}:${selected.index}`))
      return;
    setPendingDelete({ ...selected, target: item.edit_id || item });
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
      setError(e);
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
      const next = drawStructure(draft.document, drawing.type, points, t);
      const created = next.layout[drawing.type];
      select(drawing.type, created.length - 1, created.at(-1));
      draft.commit(next);
      setDrawing(null);
      setError("");
    } catch (e) {
      setError(e);
    }
  };

  if (!document)
    return (
      <div className="empty-state">
        {draft.error ? (
          <>
            <AlertTriangle size={26} />
            <h2>{t("live.cannotLoadEditableLayout")}</h2>
            <p>{draft.error}</p>
          </>
        ) : (
          <p>{t("live.loadingWallsFloorsOpeningsAndFurniture")}</p>
        )}
        {draft.error && (
          <button className="secondary-button" onClick={draft.reload}>
            {t("live.reload")}
          </button>
        )}
        <button className="text-button" onClick={onClose}>
          {reviewing
            ? t("live.backToLayoutReview")
            : onLayoutSaved
              ? t("live.backToTour")
              : t("live.backTo3DPreview")}
        </button>
      </div>
    );

  const selectedName = item
    ? labelFor(item, selected.type, selected.index, duplicates)
    : t("live.selectAnObject");
  const changeTool = (id) => {
    cancelPlacement();
    setTool(id);
    setMulti([]);
    if (designMode) onDesignModeChange?.(id === "walls" ? "walls" : "floor");
    setDrawing(null);
    setPendingDelete(null);
    cancelOpening();
    setError("");
    if (
      selected?.type === "walls" &&
      item &&
      ["openings", "passages"].includes(id)
    ) {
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
      <ProgressBoundary label={t("live.openingFloorMaterialStudio")}>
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
      <ProgressBoundary label={t("live.openingFurnitureDesigner")}>
        <DiyStudio
          onClose={() => setDiyOpen(null)}
          onUse={applyDiy}
          active={isActive}
          placementSize={
            diyOpen.mode === "edit"
              ? [
                  diyOpen.item.width,
                  diyOpen.item.depth,
                  diyOpen.item.height,
                ]
              : null
          }
          initialDesign={diyOpen.item?.diy}
          useLabel={
            diyOpen.mode === "edit"
              ? t("live.applyToSelectedFurniture")
              : t("live.choosePositionOnPlan")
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
      <span>{t("live.showCeilingLights")}</span>
      <small aria-hidden="true">
        {t("live.nightLightingHasSeparateControls")}
      </small>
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
      canSelect={pickingWall ? (type) => type === "walls" : canSelect}
      onSelect={(target) => {
        if (busy || aiPreview || drawing || placement || architecturePlacement)
          return;
        if (!target) {
          if (!pickingWall) clearSelection();
          return;
        }
        const { type, index } = target;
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
        if (
          !architecturePlacement ||
          event.target.closest(".architecture-placement-bar")
        )
          return;
        const field = event.currentTarget.querySelector(
          ".architecture-placement-bar input:focus",
        );
        field?.blur();
      }}
    >
      {architecturePlacement && (
        <ArchitecturePlacementBar
          key={
            architecturePlacement.configuration.preset_id ??
            architecturePlacement.configuration.light_kind
          }
          placement={architecturePlacement}
          result={architectureResult}
          busy={busy}
          onChange={placementTools.changePlacement}
          onConfirm={placementTools.confirmPlacement}
          onCancel={cancelPlacement}
        />
      )}
      {placement && (
        <FurniturePlacementBar
          placementTools={placementTools}
          rooms={document.layout.rooms}
          busy={busy}
        />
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
              ? t("live.clickStartAndEndPoints")
              : t("live.clickBoundaryCornersInOrderThen")}{" "}
            {t("live.selected")} {drawing.points.length} {t("live.points")}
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
            {t("live.undoPoint")}
          </button>
          {drawing.type !== "walls" && (
            <button
              disabled={busy || drawing.points.length < 3}
              onClick={() => finishDrawing()}
            >
              {t("live.finishDrawing")}
            </button>
          )}
          <button
            disabled={busy}
            onClick={() => {
              setDrawing(null);
              setError("");
            }}
          >
            {t("live.cancelDrawing")}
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
            <strong>{t("live.deleteSelection", { name: selectedName })}</strong>
            <p>
              {pendingDelete.type === "walls"
                ? t("live.alsoRemovesAttachedDoorsWindowsOr", {
                    openings: document.layout.openings.filter(
                      (o) => o.wall_id === item?.id,
                    ).length,
                  })
                : pendingDelete.type === "rooms"
                  ? t("live.deletesThisSpaceAndItsFloor", {
                      items: document.furniture.items.filter(
                        (f) => f.room_id === item?.id,
                      ).length,
                    })
                  : t("live.youCanUndoTheDeletion")}
            </p>
            {pendingDelete.type === "rooms" && (
              <label>
                <input
                  type="checkbox"
                  checked={deleteFurniture}
                  onChange={(e) => setDeleteFurniture(e.target.checked)}
                />
                {t("live.deleteFurnitureInThisSpaceToo")}
              </label>
            )}
          </div>
          <button disabled={busy} onClick={confirmRemove}>
            {t("live.confirmDeletion")}
          </button>
          <button disabled={busy} onClick={() => setPendingDelete(null)}>
            {t("gaussian.cancel")}
          </button>
        </div>
      )}
      <EditorFeedback
        applyHistory={applyHistory}
        resetDesign={resetDesign}
        editing={
          !!(
            preview ||
            aiPreview ||
            drawing ||
            placement ||
            architecturePlacement
          )
        }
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

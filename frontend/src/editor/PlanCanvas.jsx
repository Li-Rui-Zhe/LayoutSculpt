import rules from "../../../shared/space-rules.json" with { type: "json" };
import { useTranslation } from "react-i18next";
import { createPickCycle, sameTarget } from "./objectPicking.js";
import { overlapPaths } from "./roomRepair.js";
import { useMemo, useRef } from "react";
import { Plus, Minus, Focus, MousePointer2, Hand } from "lucide-react";
import { snapFurniture } from "./designTools.js";
import { batchFurniture } from "./batch.js";
import { fitOutline } from "./autoOutline.js";
import {
  rotateFurniture,
  rotationFromPointer,
  round,
  moveSelection,
} from "./geometry.js";
import {
  PlanFloor,
  PlanWalls,
  PlanFurniture,
  PlanHandles,
} from "./PlanLayers.jsx";

export function PlanCanvas({
  issues = [],
  job,
  compareSource,
  sourceLoadFailed,
  setSourceLoadFailed,
  sourceUrl,
  draft,
  setPreview,
  aiPreview,
  busy,
  setError,
  setPendingDelete,
  svg,
  drag,
  navigation,
  document,
  movementFeedback,
  planBounds,
  selection,
  openings,
  placementTools,
  transform,
  drawingTools,
}) {
  const { t } = useTranslation();
  const overlaps = useMemo(
    () => overlapPaths(draft.document.layout.rooms, issues),
    [draft.document, issues],
  );
  const { tool, selected, item, active, select, multi, setMulti, locked } =
    selection;
  const {
    pickingWall,
    openingKind,
    openingPreview,
    cancelOpening,
    openingTool,
    targetWallId,
    chooseOpeningWall,
  } = openings;
  const {
    placement,
    placementResult,
    movePlacement,
    confirmPlacement,
    architecturePlacement,
    architectureResult,
  } = placementTools;
  const { move, rotate, step } = transform;
  const { drawing, setDrawing, finishDrawing } = drawingTools;
  const installing = openingTool && !!(pickingWall || openingKind);
  const canPick =
    !busy && !drawing && !placement && !architecturePlacement && !aiPreview;
  const cycle = useRef(null);
  cycle.current ??= createPickCycle();
  const { clearSelection, canSelect, selectFromCanvas } = selection;
  const { zoom, focusPoint } = navigation;
  const placementPointer = useRef(null);
  const lastNavigationClick = useRef(false);
  const box = planBounds,
    w = box.width / zoom,
    h = box.height / zoom;
  const viewBox = `${(focusPoint?.x ?? box.x + box.width / 2) - w / 2} ${(focusPoint?.y ?? box.y + box.height / 2) - h / 2} ${w} ${h}`;
  const pointAt = (event) => {
    const matrix = svg.current.getScreenCTM();
    if (!matrix) return { x: 0, y: 0 };
    return new DOMPoint(event.clientX, event.clientY).matrixTransform(
      matrix.inverse(),
    );
  };
  const begin = (event, target, handle = null) => {
    if (
      busy ||
      aiPreview ||
      drawing ||
      drag.current ||
      !event.isPrimary ||
      event.button !== 0
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    lastNavigationClick.current = false;
    if (event.shiftKey && target.type === "furniture" && handle == null) {
      const previous = multi.length
        ? multi
        : selected?.type === "furniture"
          ? [selected.index]
          : [];
      const next = previous.includes(target.index)
        ? previous.filter((i) => i !== target.index)
        : [...previous, target.index];
      if (!next.length) clearSelection();
      else {
        setMulti(next);
        select("furniture", next.at(-1));
      }
      return;
    }
    const stack = [];
    if (handle == null) {
      for (const node of svg.current.ownerDocument.elementsFromPoint(
        event.clientX,
        event.clientY,
      )) {
        const hit = node.closest("[data-plan-object]");
        if (!hit || !svg.current.contains(hit)) continue;
        const [type, index] = hit.dataset.planObject.split(":");
        stack.push({ type, index: Number(index) });
      }
      if (!stack.length) stack.push(target);
      if (
        cycle.current.preferSelected(event, selected) &&
        stack.some((hit) => sameTarget(hit, selected))
      )
        target = selected;
    }
    const tap = () => {
      const next = cycle.current(stack, event, selected);
      if (next) selectFromCanvas(next);
    };
    if (
      handle == null &&
      (!active(target.type, target.index) ||
        locked.includes(`${target.type}:${target.index}`))
    ) {
      navigation.beginPan(event, tap);
      return;
    }
    if (locked.includes(`${target.type}:${target.index}`)) return;
    if (
      target.type === "furniture" &&
      !multi.includes(target.index) &&
      handle == null
    ) {
      const group = document.furniture.items[target.index].edit_group;
      setMulti(
        group
          ? document.furniture.items.flatMap((f, i) =>
              f.edit_group === group ? [i] : [],
            )
          : [target.index],
      );
    }
    if (!sameTarget(selected, target)) select(target.type, target.index);
    svg.current.focus();
    svg.current.setPointerCapture(event.pointerId);
    drag.current = {
      origin: pointAt(event),
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      tap: handle == null ? tap : null,
      threshold: event.pointerType === "touch" ? 9 : 5,
      document: draft.document,
      target,
      handle,
      latest: null,
    };
  };
  const pointerMove = (event) => {
    if ((placement || architecturePlacement) && !event.buttons) {
      movePlacement(pointAt(event));
      return;
    }
    if (navigation.movePan(event)) return;
    if (!drag.current || event.pointerId !== drag.current.pointerId) return;
    const gesture = drag.current;
    if (
      !gesture.latest &&
      Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) <=
        gesture.threshold
    )
      return;
    gesture.tap = null;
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
    if (current && current.pointerId !== event.pointerId) return;
    drag.current = null;
    if (svg.current.hasPointerCapture(event.pointerId))
      svg.current.releasePointerCapture(event.pointerId);
    if (!cancel && current && current.document !== draft.document) {
      setPreview(null);
      setError({ localKey: "draft.designUpdatedDragCanceledTryAgain" });
      return;
    }
    if (
      !cancel &&
      current?.tap &&
      Math.hypot(event.clientX - current.x, event.clientY - current.y) <=
        current.threshold
    )
      current.tap();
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
  const bindObject = (type, index) => {
    const enabled =
      canPick && (installing ? type === "walls" : canSelect(type));
    if (!enabled) return { tabIndex: -1, pointerEvents: "none" };
    const target = { type, index };
    const key = type + ":" + index;
    const movable = !installing && active(type, index) && !locked.includes(key);
    return {
      "data-plan-object": key,
      "aria-pressed": active(type, index),
      tabIndex: 0,
      style: { cursor: movable ? "move" : "pointer", pointerEvents: "auto" },
      onKeyDown(event) {
        if (event.key !== "Enter") return;
        event.preventDefault();
        event.stopPropagation();
        if (installing) chooseOpeningWall(document.layout.walls[index].id);
        else selectFromCanvas(target);
      },
      onPointerDown(event) {
        if (!installing) return begin(event, target);
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        lastNavigationClick.current = false;
        svg.current.focus({ preventScroll: true });
        chooseOpeningWall(document.layout.walls[index].id, pointAt(event));
      },
    };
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
      setError({ localKey: "openings.coordinatesMustBeBetween60And" });
      return;
    }
    if (drawing.points.some((p) => p.x === point.x && p.y === point.y)) return;
    if (drawing.points.length >= (drawing.type === "walls" ? 2 : rules.maxRoomCorners)) return;
    const points = [...drawing.points, point];
    setDrawing({ ...drawing, points });
    if (drawing.type === "walls" && points.length === 2) finishDrawing(points);
  };
  return (
    <section
      className={`plan-editor-canvas${compareSource ? " comparing-source" : ""}`}
    >
      {compareSource && (
        <figure className="plan-source-pane">
          <figcaption>{t("openings.uploadedPlan")}</figcaption>
          {sourceLoadFailed ? (
            <p role="status">{t("openings.originalFailedToLoad")}</p>
          ) : (
            <img
              src={sourceUrl}
              alt={t("openings.originalUploadedFloorPlan")}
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
          <small>
            {t("openings.placementGuideSuggestionsRemainAfterRelease")}
          </small>
        </div>
      )}
      <div className="plan-sheet-head">
        <span>
          <i />
          {compareSource
            ? t("openings.currentPlan")
            : t("openings.topViewCoordinatesInMeters")}
        </span>
        <small>
          {canPick &&
          !installing &&
          !navigation.panMode &&
          !navigation.spaceHeld
            ? t("openings.clickToSelectClickAgainTo")
            : t("openings.planEditorEditsSavedAsA")}
        </small>
      </div>
      <svg
        ref={svg}
        viewBox={viewBox}
        role="application"
        aria-label={t("openings.editableFloorPlan")}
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
            movePlacement(pointAt(event));
            return;
          }
          navigation.onPointerDownCapture(event);
        }}
        onPointerDown={(event) => {
          lastNavigationClick.current = !drawing;
          if (drawing) drawPoint(event);
          else if (event.button === 0)
            navigation.beginPan(
              event,
              canPick && !installing ? clearSelection : null,
            );
        }}
        onDoubleClick={() => {
          if (!drawing && lastNavigationClick.current) navigation.reset();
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
            Math.hypot(event.clientX - down.x, event.clientY - down.y) <= 5 &&
            event.clientX >= rect.left &&
            event.clientX <= rect.right &&
            event.clientY >= rect.top &&
            event.clientY <= rect.bottom
          ) {
            confirmPlacement(pointAt(event));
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
          if (placement || architecturePlacement) return;
          if (e.key === "Escape") {
            e.preventDefault();
            const wasPanning = navigation.finishPan(null, true);
            if (navigation.panMode) navigation.setPanMode(false);
            else if (!wasPanning && !drag.current && !drawing && !installing)
              clearSelection();
            drag.current = null;
            setPreview(null);
            setDrawing(null);
            setPendingDelete(null);
            cancelOpening();
            return;
          }
          if (drag.current || navigation.panMode || navigation.spaceHeld)
            return;
          if (
            item &&
            selected?.type === "furniture" &&
            ["[", "]"].includes(e.key)
          ) {
            e.preventDefault();
            rotate(
              item.rotation + (e.key === "[" ? -1 : 1) * (e.shiftKey ? 90 : 15),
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
            move(...offsets[e.key].map((v) => v * (e.shiftKey ? 10 : 1)));
          }
        }}
      >
        <PlanFloor
          job={job}
          document={document}
          active={active}
          box={box}
          bindObject={bindObject}
        />
        <PlanWalls
          document={document}
          active={active}
          bindObject={bindObject}
          openingKind={openingKind}
          openingPreview={openingPreview}
          openingTool={installing}
          targetWallId={targetWallId}
        />
        <PlanFurniture
          document={document}
          active={active}
          bindObject={bindObject}
        />
        {document === draft.document &&
          overlaps.map((path, i) => (
            <path
              key={i}
              d={path}
              fill="#f47721"
              fillOpacity=".6"
              fillRule="evenodd"
              stroke="#b84b0c"
              strokeWidth="1.5"
              vectorEffect="non-scaling-stroke"
              pointerEvents="none"
              aria-label={t("openings.roomOverlap")}
            />
          ))}
        <PlanHandles
          placement={placement}
          tool={tool}
          selected={selected}
          drawing={drawing}
          document={document}
          movementFeedback={movementFeedback}
          item={item?.edit_locked || installing ? null : item}
          architectureResult={architectureResult}
          rotate={rotate}
          begin={begin}
          placementResult={placementResult}
        />
      </svg>
      <div className="plan-navigation">
        <p className="plan-navigation-hint" id={`plan-navigation-${job.id}`}>
          {t("openings.scrollToZoomDragEmptySpace")}
        </p>
        <div className="plan-zoom">
          <div
            className="plan-navigation-modes"
            role="group"
            aria-label={t("openings.canvasMode")}
          >
            <button
              aria-label={t("openings.selectAndEdit")}
              title={t("openings.selectAndEditSelectAnObject")}
              aria-pressed={!navigation.panMode}
              onClick={() => navigation.setPanMode(false)}
            >
              <MousePointer2 size={15} />
            </button>
            <button
              aria-label={t("openings.panCanvas")}
              title={t("openings.panDragAnywhereOnTheCanvas")}
              aria-pressed={navigation.panMode}
              onClick={() => navigation.setPanMode(true)}
            >
              <Hand size={15} />
            </button>
          </div>
          <button
            aria-label={t("openings.zoomOut")}
            onClick={() => navigation.zoomBy(1 / 1.2)}
          >
            <Minus size={15} />
          </button>
          <span className="plan-zoom-value">{Math.round(zoom * 100)}%</span>
          <button
            aria-label={t("openings.zoomIn")}
            onClick={() => navigation.zoomBy(1.2)}
          >
            <Plus size={15} />
          </button>
          <button
            aria-label={t("openings.fitPlan")}
            title={t("openings.fitPlanDoubleClickEmptySpace")}
            onClick={navigation.reset}
          >
            <Focus size={15} />
          </button>
        </div>
      </div>
      <div className="plan-legend">
        <span>
          <i />
          {t("versions.walls")}
        </span>
        <span>
          <i className="window" />
          {t("live.window")}
        </span>
        <span>
          <i className="passage" />
          {t("live.openPassage")}
        </span>
        <span>{t("openings.arrowsToNudgeShiftForFaster")}</span>
      </div>
    </section>
  );
}

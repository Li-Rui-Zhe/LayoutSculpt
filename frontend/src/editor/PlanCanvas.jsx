import { useRef } from "react";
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
    moveArchitecturePlacement,
    confirmArchitecturePlacement,
  } = placementTools;
  const { move, rotate, step } = transform;
  const { drawing, setDrawing, finishDrawing } = drawingTools;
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
  return (
    <section
      className={`plan-editor-canvas${compareSource ? " comparing-source" : ""}`}
    >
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
          if (drag.current || navigation.panMode || navigation.spaceHeld)
            return;
          if (selected?.type === "furniture" && ["[", "]"].includes(e.key)) {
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
          placement={placement}
          tool={tool}
          drawing={drawing}
          document={document}
          select={select}
          begin={begin}
          box={box}
          active={active}
        />
        <PlanWalls
          placement={placement}
          tool={tool}
          busy={busy}
          pickingWall={pickingWall}
          openingKind={openingKind}
          openingPreview={openingPreview}
          drawing={drawing}
          svg={svg}
          lastNavigationClick={lastNavigationClick}
          document={document}
          openingTool={openingTool}
          targetWallId={targetWallId}
          select={select}
          chooseOpeningWall={chooseOpeningWall}
          pointAt={pointAt}
          begin={begin}
          active={active}
        />
        <PlanFurniture
          placement={placement}
          tool={tool}
          drawing={drawing}
          document={document}
          select={select}
          begin={begin}
          active={active}
        />
        <PlanHandles
          placement={placement}
          tool={tool}
          selected={selected}
          drawing={drawing}
          document={document}
          movementFeedback={movementFeedback}
          item={item}
          architectureResult={architectureResult}
          rotate={rotate}
          begin={begin}
          placementResult={placementResult}
        />
      </svg>
      <div className="plan-navigation">
        <p className="plan-navigation-hint" id={`plan-navigation-${job.id}`}>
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
          <span className="plan-zoom-value">{Math.round(zoom * 100)}%</span>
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
  );
}

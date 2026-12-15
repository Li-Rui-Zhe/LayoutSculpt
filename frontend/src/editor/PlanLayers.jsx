import { useMemo } from "react";
import { RotateCw } from "lucide-react";
import { wallSides } from "./designTools.js";
import { floorColor } from "../materials/assignments.js";
import { resolveMaterial } from "../materials/custom.js";
import {
  normalizeRotation,
  center,
  polygonArea,
  openingPoints,
  furnitureNames,
  furnitureCorners,
  openingNames,
  lightColors,
  toolFor,
  doorLeafSegments,
} from "./geometry.js";

const floorColors = {
  default: "#e3d6b8",
  oak: "#dbc395",
  walnut: "#96785e",
  tile: "#e3e4dc",
  stone: "#b1bbbc",
};
export function PlanFloor({
  job,
  placement,
  tool,
  drawing,
  document,
  select,
  begin,
  box,
  active,
}) {
  return (
    <>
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
        points={document.layout.outline.map((p) => `${p.x},${p.y}`).join(" ")}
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
              points={room.polygon.map((p) => `${p.x},${p.y}`).join(" ")}
              fill={floorColor(
                room,
                floorColors[room.floor_finish || "default"],
              )}
              fillOpacity={room.floor_enabled === false ? 0.12 : 0.78}
              stroke={active("rooms", index) ? "#367e64" : "#b7c4b2"}
              strokeWidth={active("rooms", index) ? 0.05 : 0.015}
              style={{
                pointerEvents: tool === "rooms" && !drawing ? "auto" : "none",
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
    </>
  );
}

export function PlanWalls({
  placement,
  tool,
  busy,
  pickingWall,
  openingKind,
  openingPreview,
  drawing,
  svg,
  lastNavigationClick,
  document,
  openingTool,
  targetWallId,
  select,
  chooseOpeningWall,
  pointAt,
  begin,
  active,
}) {
  const wallsById = useMemo(
    () => new Map(document.layout.walls.map((wall) => [wall.id, wall])),
    [document.layout.walls],
  );
  return (
    <>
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
            pointerEvents: tool === "walls" || openingTool ? "auto" : "none",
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
          const wall = wallsById.get(opening.wall_id);
          if (!wall || ![opening.offset, opening.width].every(Number.isFinite))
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
                doorLeafSegments(opening, wall).map(([hinge, tip], leaf) => (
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
                ))}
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
        const wall = wallsById.get(opening.wall_id);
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
              stroke={active("openings", index) ? "#61b78a" : "#eaf0e8"}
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
    </>
  );
}

export function PlanFurniture({
  placement,
  tool,
  drawing,
  document,
  select,
  begin,
  active,
}) {
  return (
    <>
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
                pointerEvents: tool === "furniture" ? "auto" : "none",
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
                stroke={active("furniture", index) ? "#297957" : "#907c5e"}
                strokeWidth={active("furniture", index) ? 0.04 : 0.018}
                strokeDasharray={f.kind === "rug" ? ".06 .04" : undefined}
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
                fontSize={Math.min(0.16, f.width / 3.5, f.depth / 2.5)}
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
            pointerEvents: tool === "lights" && !drawing ? "auto" : "none",
            cursor: "grab",
          }}
        >
          <circle
            cx={light.x}
            cy={light.y}
            r=".2"
            fill={light.enabled ? lightColors[light.temperature] : "#abb0a4"}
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
    </>
  );
}

export function PlanHandles({
  placement,
  tool,
  selected,
  drawing,
  document,
  movementFeedback,
  item,
  architectureResult,
  rotate,
  begin,
  placementResult,
}) {
  return (
    <>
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
            <text x={p.x + 0.13} y={p.y - 0.1} className="dimension-label">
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
            points={drawing.points.map((p) => `${p.x},${p.y}`).join(" ")}
            fill="none"
            stroke="#db8736"
            strokeWidth=".05"
          />
          {drawing.points.map((p, i) => (
            <g key={i}>
              <circle cx={p.x} cy={p.y} r=".07" fill="#db8736" />
              <text x={p.x + 0.1} y={p.y - 0.1} className="dimension-label">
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
    </>
  );
}

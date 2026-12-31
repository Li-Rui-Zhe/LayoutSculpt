import { limitText, matchesTerms } from "../text.js";
import rules from "../../../shared/space-rules.json" with { type: "json" };
import { i18n, localizedLabels } from "../i18n/index.js";
import {
  furnitureCorners,
  polygonArea,
  overlapArea,
  clipRing,
} from "./planShapes.js";
export { furnitureCorners, polygonArea, overlapArea } from "./planShapes.js";
import {
  structureObstacles,
  structureCollision,
  validFurnitureDimensions,
  validFurnitureElevation,
} from "./placementRules.js";
import polygonClipping from "polygon-clipping";
import { designIssues } from "../diy/design.js";
import { boundaryProblem, boundaryKeys } from "./balcony.js";
import { openingParts } from "./openingVisuals.js";
import whiteTemplates from "../../../assets/white-model/furniture.json" with { type: "json" };
import {
  furnitureKeys,
  furnitureNames,
  furnitureName,
} from "../library/furnitureName.js";
import { facetLabel } from "../library/catalogLabels.js";

export function segmentInside(a, b, polygon) {
  if (!contains(a, polygon) || !contains(b, polygon)) return false;
  const dx = b.x - a.x,
    dy = b.y - a.y,
    ts = [0, 1],
    length2 = dx * dx + dy * dy;
  if (length2 < 1e-12) return true;
  for (let i = 0; i < polygon.length; i++) {
    const c = polygon[i],
      d = polygon[(i + 1) % polygon.length],
      ex = d.x - c.x,
      ey = d.y - c.y;
    const denominator = dx * ey - dy * ex;
    if (Math.abs(denominator) > 1e-10) {
      const t = ((c.x - a.x) * ey - (c.y - a.y) * ex) / denominator;
      const u = ((c.x - a.x) * dy - (c.y - a.y) * dx) / denominator;
      if (t > 0 && t < 1 && u >= 0 && u <= 1) ts.push(t);
    } else if (Math.abs((c.x - a.x) * dy - (c.y - a.y) * dx) < 1e-8) {
      for (const p of [c, d]) {
        const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2;
        if (t > 0 && t < 1) ts.push(t);
      }
    }
  }
  ts.sort((a, b) => a - b);
  return ts
    .slice(1)
    .every((t, i) =>
      contains(
        { x: a.x + (dx * (t + ts[i])) / 2, y: a.y + (dy * (t + ts[i])) / 2 },
        polygon,
      ),
    );
}
export function polygonInside(points, polygon) {
  return points.every((a, i) =>
    segmentInside(a, points[(i + 1) % points.length], polygon),
  );
}
function collinearOverlap(a, b) {
  const dx = a.end.x - a.start.x,
    dy = a.end.y - a.start.y,
    len = wallLength(a);
  if (len < 1e-8) return false;
  if (
    [b.start, b.end].some(
      (p) => Math.abs((p.x - a.start.x) * dy - (p.y - a.start.y) * dx) > 1e-7,
    )
  )
    return false;
  const values = [b.start, b.end].map(
    (p) => ((p.x - a.start.x) * dx + (p.y - a.start.y) * dy) / len,
  );
  return (
    Math.min(len, Math.max(...values)) - Math.max(0, Math.min(...values)) > 1e-6
  );
}

export function splitRoom(document, index, axis, coordinate, id) {
  const next = clone(document),
    room = next.layout.rooms[index];
  if (!room || next.layout.rooms.length >= rules.maxRooms)
    throw Error(i18n.t("objects.spaceSplitLimit"));
  const rect = (x1, y1, x2, y2) => [
    [
      [x1, y1],
      [x2, y1],
      [x2, y2],
      [x1, y2],
    ],
  ];
  const halves =
    axis === "x"
      ? [rect(-61, -61, coordinate, 61), rect(coordinate, -61, 61, 61)]
      : [rect(-61, -61, 61, coordinate), rect(-61, coordinate, 61, 61)];
  const parts = halves.map((half) =>
    polygonClipping.intersection(clipRing(room.polygon), half),
  );
  if (parts.some((p) => p.length !== 1 || p[0].length !== 1))
    throw Error(i18n.t("objects.theSplitMustCrossTheSpace"));
  const rooms = parts.map((part, i) => ({
    ...clone(room),
    id: i ? id : room.id,
    name: `${limitText(room.name, 55)} ${i + 1}`,
    polygon: part[0][0]
      .slice(0, -1)
      .map(([x, y]) => ({ x: round(x), y: round(y) })),
  }));
  if (rooms.some((r) => polygonArea(r.polygon) < 0.2 || r.polygon.length > rules.maxRoomCorners))
    throw Error(i18n.t("objects.eachNewSpaceMustCoverAt"));
  for (const f of next.furniture.items.filter((f) => f.room_id === room.id)) {
    const target = rooms.find((r) => itemFits(f, r));
    if (!target) throw Error(i18n.t("objects.theSplitCrossesFurnitureMoveIt"));
    f.room_id = target.id;
  }
  if (Object.hasOwn(next.layout.room_uses || {}, room.id)) {
    const uses = next.layout.room_uses;
    next.layout.room_uses = { ...uses, [id]: uses[room.id] };
  }
  next.layout.rooms.splice(index, 1, ...rooms);
  return next;
}

export function removeObject(document, selected, deleteFurniture = false) {
  const next = clone(document);
  if (selected.type === "rooms") {
    const room = next.layout.rooms[selected.index];
    next.layout.rooms.splice(selected.index, 1);
    delete next.layout.room_uses?.[room.id];
    const linked = next.furniture.items.filter((f) => f.room_id === room.id);
    if (deleteFurniture)
      next.furniture.items = next.furniture.items.filter(
        (f) => f.room_id !== room.id,
      );
    else
      for (const f of linked) {
        const target = next.layout.rooms.find((r) => itemFits(f, r));
        if (!target)
          throw Error(i18n.t("objects.cannotReassignFurnitureInThisSpace"));
        f.room_id = target.id;
      }
  } else if (selected.type === "walls") {
    const wall = next.layout.walls[selected.index];
    next.layout.openings = next.layout.openings.filter(
      (o) => o.wall_id !== wall.id,
    );
    next.layout.walls.splice(selected.index, 1);
  } else if (selected.type === "furniture")
    next.furniture.items.splice(selected.index, 1);
  else if (selected.type === "lights")
    next.layout.lights.splice(selected.index, 1);
  else if (selected.type === "openings")
    next.layout.openings.splice(selected.index, 1);
  return next;
}

export function toolFor(type, item) {
  return type === "openings" && item?.kind === "passage" ? "passages" : type;
}
export function objectEntries(document, tool) {
  if (tool === "outline")
    return [
      {
        type: "outline",
        index: 0,
        object: {
          name: i18n.t("objects.floorPlanOutline"),
          polygon: document.layout.outline,
        },
      },
    ];
  const type = tool === "passages" ? "openings" : tool;
  const list =
    type === "furniture" ? document.furniture.items : document.layout[type];
  return list
    .map((object, index) => ({ type, index, object }))
    .filter(
      ({ object }) =>
        type !== "openings" ||
        (tool === "passages"
          ? object.kind === "passage"
          : object.kind !== "passage"),
    );
}

export function searchEntries(entries, query, rooms = []) {
  if (!query.trim()) return entries;
  const byRoom = new Map(rooms.map((room) => [room.id, room]));
  return entries.filter(({ object, index, type }) => {
    const room = byRoom.get(object.room_id);
    const fields = [
      object.name,
      object.id,
      index + 1,
      objectTerms[type]?.[object.kind],
      room?.name,
      objectTerms.rooms[room?.kind],
    ];
    if (type === "walls")
      fields.push(
        objectTerms.walls[object.exterior ? "exterior" : "partition"],
        objectTerms.walls[object.boundary_type || "wall"],
      );
    if (type === "furniture")
      fields.push(
        furnitureName(object, "zh"),
        furnitureName(object, "en"),
        facetLabel(object.asset_family, "zh"),
        facetLabel(object.asset_family, "en"),
        ...Object.values(whiteTemplates[object.white_template]?.label || {}),
      );
    return matchesTerms(query, fields);
  });
}

export function doorLeafPoints(opening, wall) {
  const [a, b] = openingPoints(opening, wall),
    hinge = opening.hinge === "end" ? b : a,
    other = opening.hinge === "end" ? a : b;
  const angle =
    (((opening.angle ?? 90) * Math.PI) / 180) *
    (opening.swing === "right" ? 1 : -1);
  const dx = other.x - hinge.x,
    dy = other.y - hinge.y;
  return [
    hinge,
    {
      x: hinge.x + dx * Math.cos(angle) - dy * Math.sin(angle),
      y: hinge.y + dx * Math.sin(angle) + dy * Math.cos(angle),
    },
  ];
}

export function doorLeafSegments(opening, wall) {
  if (opening.door_leaf === false || opening.kind !== "door") return [];
  if (!opening.door_style || opening.door_style === "hinged")
    return [doorLeafPoints(opening, wall)];
  const dx = wall.end.x - wall.start.x,
    dy = wall.end.y - wall.start.y,
    length = Math.hypot(dx, dy);
  const point = (x, z) => ({
    x: wall.start.x + ((opening.offset + x) * dx) / length - (z * dy) / length,
    y: wall.start.y + ((opening.offset + x) * dy) / length + (z * dx) / length,
  });
  return openingParts(opening, wall.thickness)
    .filter((p) => p.role === "leaf")
    .map((p) => {
      const half = p.size[0] / 2,
        c = Math.cos(p.angle) * half,
        s = Math.sin(p.angle) * half;
      return [
        point(p.position[0] - c, p.position[2] + s),
        point(p.position[0] + c, p.position[2] - s),
      ];
    });
}
const lightKeys = {
  bulb: "objects.bulb",
  pendant: "objects.pendant",
  floor_lamp: "objects.floorLamp",
  ceiling: "objects.ceilingLight",
  downlight: "objects.downlight",
  table_lamp: "objects.tableLamp",
};
export const lightNames = localizedLabels(lightKeys);
export const lightColors = {
  2700: "#ffba70",
  3000: "#ffd091",
  4000: "#ffe4bb",
  6500: "#e3f0ff",
};
export { furnitureNames };
const openingKeys = {
  door: "live.door",
  window: "live.window",
  passage: "live.openPassage",
};
export const openingNames = localizedLabels(openingKeys);
export const floorFinishes = localizedLabels({
  default: "objects.keepOriginal",
  oak: "objects.naturalOak",
  walnut: "objects.darkWoodFloor",
  tile: "objects.lightTile",
  stone: "objects.grayStone",
});
export const wallFinishes = localizedLabels({
  default: "objects.keepOriginal",
  white: "objects.warmWhite",
  cream: "objects.cream",
  sage: "objects.sageGreen",
  gray: "objects.lightGray",
});
const roomKeys = {
  living: "objects.livingRoom",
  dining: "objects.diningRoom",
  bedroom: "objects.bedroom",
  kitchen: "objects.kitchen",
  bathroom: "objects.bathroom",
  shower_room: "objects.showerRoom",
  sauna: "objects.sauna",
  balcony: "objects.balcony",
  hall: "objects.hallPassage",
  study: "objects.study",
  other: "objects.other",
};
export const roomNames = localizedLabels(roomKeys);

// Index both translations once so a language switch keeps the current matches.
function bilingualTerms(keys) {
  return Object.fromEntries(
    Object.entries(keys).map(([id, key]) => [
      id,
      [i18n.t(key, { lng: "zh" }), i18n.t(key, { lng: "en" })].join(" "),
    ]),
  );
}
const objectTerms = {
  rooms: bilingualTerms(roomKeys),
  furniture: bilingualTerms(furnitureKeys),
  openings: bilingualTerms(openingKeys),
  lights: bilingualTerms(lightKeys),
  walls: bilingualTerms({
    ...boundaryKeys,
    exterior: "structure.exteriorWall",
    partition: "structure.partition",
  }),
};
export const round = (value) => Math.round(value * 1000) / 1000;
export const clone = (value) => structuredClone(value);
export const wallLength = (wall) =>
  Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
export function center(points) {
  return {
    x: points.reduce((s, p) => s + p.x, 0) / points.length,
    y: points.reduce((s, p) => s + p.y, 0) / points.length,
  };
}
export function bounds(layout) {
  const points = [
    ...layout.outline,
    ...layout.rooms.flatMap((room) => room.polygon),
    ...layout.walls.flatMap((wall) => [wall.start, wall.end]),
  ];
  const minX = Math.min(...points.map((p) => p.x)),
    maxX = Math.max(...points.map((p) => p.x));
  const minY = Math.min(...points.map((p) => p.y)),
    maxY = Math.max(...points.map((p) => p.y));
  return {
    x: minX - 0.8,
    y: minY - 0.8,
    width: Math.max(3, maxX - minX + 1.6),
    height: Math.max(3, maxY - minY + 1.6),
  };
}
export function toDraft(data) {
  if (restorableDraft(data)) return clone(data);
  return {
    layout: Object.fromEntries(
      [
        "title",
        "confidence",
        "scale_note",
        "dimension_basis",
        "warnings",
        "outline",
        "rooms",
        ...(data.room_uses ? ["room_uses"] : []),
        "walls",
        "openings",
        "lights",
        "presentation_layers",
      ].map((key) => [
        key,
        clone(
          ["lights", "presentation_layers"].includes(key)
            ? data[key] || []
            : key === "dimension_basis"
              ? data[key] || null
              : data[key],
        ),
      ]),
    ),
    furniture: {
      items: clone(data.furniture || []),
      notes: clone(data.furniture_notes || []),
    },
  };
}
export function contains(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i],
      b = polygon[j];
    const cross = (point.x - a.x) * (b.y - a.y) - (point.y - a.y) * (b.x - a.x);
    if (
      Math.abs(cross) < 1e-6 &&
      point.x >= Math.min(a.x, b.x) - 1e-6 &&
      point.x <= Math.max(a.x, b.x) + 1e-6 &&
      point.y >= Math.min(a.y, b.y) - 1e-6 &&
      point.y <= Math.max(a.y, b.y) + 1e-6
    )
      return true;
    if (
      a.y > point.y !== b.y > point.y &&
      point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
    )
      inside = !inside;
  }
  return inside;
}
export function itemFits(item, room) {
  return polygonInside(furnitureCorners(item), room.polygon);
}
// 功能分区不是障碍；用所有可用地面的并集检查整个占地，保留凹口与孔洞。
export function furnitureSpace(layout) {
  const rooms = layout.rooms.filter((r) => !r.edit_hidden);
  const area = rooms.length
    ? polygonClipping.union(...rooms.map((r) => clipRing(r.polygon)))
    : [];
  const walls = structureObstacles(layout).filter((p) => p.kind === "wall");
  return (item) => {
    if (!area.length) return null;
    const own = rooms.find((r) => r.id === item.room_id);
    if ((!own || !itemFits(item, own)) && structureCollision(item, walls))
      return null;
    const corners = furnitureCorners(item);
    if (
      polygonClipping
        .difference(clipRing(corners), area)
        .some((p) => polygonArea(p[0].map(([x, y]) => ({ x, y }))) > 1e-6)
    )
      return null;
    return (
      rooms.find((r) => r.id === item.room_id && contains(item, r.polygon)) ||
      rooms.find((r) => contains(item, r.polygon)) ||
      null
    );
  };
}
export function normalizeRotation(angle) {
  if (!Number.isFinite(angle))
    throw new Error(i18n.t("validation.rotationMustBeFinite"));
  return round(((angle % 360) + 360) % 360) % 360;
}
export function rotationFromPointer(item, origin, point, snap = 1) {
  // 靠近旋转中心时保持原角度，避免 atan2 在中心附近突然跳转。
  if (Math.hypot(point.x - item.x, point.y - item.y) < 0.05)
    return normalizeRotation(item.rotation);
  const angle = (p) => Math.atan2(p.y - item.y, p.x - item.x);
  const delta = ((angle(point) - angle(origin)) * 180) / Math.PI;
  return normalizeRotation(Math.round((item.rotation + delta) / snap) * snap);
}
export function reconcileFurnitureRoom(document, item) {
  const oldRoom = document.layout.rooms.find(
    (room) => room.id === item.room_id,
  );
  if (!oldRoom || oldRoom.edit_hidden || !itemFits(item, oldRoom)) {
    const room = furnitureSpace(document.layout)(item);
    if (room) item.room_id = room.id;
  }
}
export function rotateFurniture(document, index, angle) {
  const next = clone(document),
    item = next.furniture.items[index];
  item.rotation = normalizeRotation(angle);
  reconcileFurnitureRoom(next, item);
  return next;
}
function distanceToWall(point, wall) {
  const dx = wall.end.x - wall.start.x,
    dy = wall.end.y - wall.start.y;
  const t = Math.max(
    0,
    Math.min(
      1,
      ((point.x - wall.start.x) * dx + (point.y - wall.start.y) * dy) /
        (dx * dx + dy * dy || 1),
    ),
  );
  return Math.hypot(
    point.x - wall.start.x - dx * t,
    point.y - wall.start.y - dy * t,
  );
}
export function moveWall(document, index, dx, dy, endpoint = null) {
  const next = clone(document),
    wall = document.layout.walls[index];
  const anchors = endpoint ? [wall[endpoint]] : [wall.start, wall.end];
  const shift = (point) => ({ x: round(point.x + dx), y: round(point.y + dy) });
  const nearAnchor = (p, tolerance) =>
    anchors.some((a) => Math.hypot(a.x - p.x, a.y - p.y) <= tolerance);
  next.layout.walls.forEach((item, i) => {
    for (const key of ["start", "end"])
      if (
        (i === index && (!endpoint || endpoint === key)) ||
        nearAnchor(item[key], 0.025)
      )
        item[key] = shift(item[key]);
  });
  const close = (p, tolerance) =>
    endpoint ? nearAnchor(p, tolerance) : distanceToWall(p, wall) <= tolerance;
  next.layout.rooms.forEach((room) => {
    room.polygon = room.polygon.map((p) =>
      close(p, wall.thickness + 0.06) ? shift(p) : p,
    );
  });
  if (wall.exterior)
    next.layout.outline = next.layout.outline.map((p) =>
      close(p, 0.03) ? shift(p) : p,
    );
  return next;
}
export function moveSelection(document, selected, dx, dy, handle = null) {
  if (selected.type === "walls")
    return moveWall(document, selected.index, dx, dy, handle);
  const next = clone(document);
  if (selected.type === "furniture") {
    const item = next.furniture.items[selected.index];
    item.x = round(item.x + dx);
    item.y = round(item.y + dy);
    reconcileFurnitureRoom(next, item);
  } else if (selected.type === "rooms") {
    if (handle === null) {
      next.layout.rooms[selected.index].polygon.forEach((p) => {
        p.x = round(p.x + dx);
        p.y = round(p.y + dy);
      });
      return next;
    }
    const point = next.layout.rooms[selected.index].polygon[handle];
    point.x = round(point.x + dx);
    point.y = round(point.y + dy);
  } else if (selected.type === "lights") {
    const light = next.layout.lights[selected.index];
    light.x = round(light.x + dx);
    light.y = round(light.y + dy);
  } else if (selected.type === "outline") {
    const points =
      handle === null ? next.layout.outline : [next.layout.outline[handle]];
    points.forEach((p) => {
      p.x = round(p.x + dx);
      p.y = round(p.y + dy);
    });
  } else if (selected.type === "openings") {
    const opening = next.layout.openings[selected.index],
      wall = next.layout.walls.find((w) => w.id === opening.wall_id);
    const length = wallLength(wall);
    const along =
      (dx * (wall.end.x - wall.start.x) + dy * (wall.end.y - wall.start.y)) /
      (length || 1);
    opening.offset = round(
      Math.max(0, Math.min(length - opening.width, opening.offset + along)),
    );
  }
  return next;
}
export function openingPoints(opening, wall) {
  const length = wallLength(wall) || 1;
  const point = (offset) => ({
    x: wall.start.x + ((wall.end.x - wall.start.x) * offset) / length,
    y: wall.start.y + ((wall.end.y - wall.start.y) * offset) / length,
  });
  return [point(opening.offset), point(opening.offset + opening.width)];
}
export function freeOpening(layout, wall, kind) {
  if (!wall) return null;
  const length = wallLength(wall),
    width = kind === "window" ? 1.2 : 0.9;
  const openings = layout.openings
    .filter((o) => o.wall_id === wall.id)
    .sort((a, b) => a.offset - b.offset);
  let start = 0.1;
  for (const item of openings) {
    if (item.offset - start >= width + 0.1) break;
    start = Math.max(start, item.offset + item.width + 0.1);
  }
  if (length - start < width + 0.1) return null;
  const bottom = kind === "window" ? 0.9 : 0;
  return {
    wall_id: wall.id,
    kind,
    offset: round(start),
    width,
    bottom,
    height: Math.min(kind === "window" ? 1.2 : 2.1, wall.height - bottom),
  };
}
// Translated messages and user-assigned names can change between checks.
export function problemKey({ type, code, index, otherIndex }) {
  return `${type}:${index}:${code}:${otherIndex ?? ""}`;
}

export function firstNewProblem(previous, next) {
  const existing = new Set(previous.map(problemKey));
  return next.find((problem) => !existing.has(problemKey(problem)));
}

export function problems(document) {
  const issues = [],
    { layout, furniture } = document;
  if (!simplePolygon(layout.outline) || polygonArea(layout.outline) < 2)
    issues.push({
      type: "outline",
      index: 0,
      code: "outline_shape",
      text: i18n.t("validation.theOutlineCrossesItselfDoublesBack"),
    });
  const fitsSpace = furnitureSpace(layout);
  const validPoint = (p) =>
    Number.isFinite(p.x) &&
    Number.isFinite(p.y) &&
    Math.abs(p.x) <= 60 &&
    Math.abs(p.y) <= 60;
  if (!layout.outline.every(validPoint))
    issues.push({
      type: "outline",
      index: 0,
      code: "outline_bounds",
      text: i18n.t("validation.outlineCoordinatesMustBeBetween60"),
    });
  layout.walls.forEach((wall, index) => {
    const boundaryIssue = boundaryProblem(wall, layout.openings);
    if (boundaryIssue)
      issues.push({ type: "walls", index, ...boundaryIssue });
    const regions = wall.finish_regions || [];
    regions.forEach((r, i) => {
      const outside =
        r.offset < 0 ||
        r.width < 0.05 ||
        r.bottom < 0 ||
        r.height < 0.05 ||
        r.offset + r.width > wallLength(wall) + 1e-6 ||
        r.bottom + r.height > wall.height + 1e-6;
      const overlap = regions
        .slice(0, i)
        .some(
          (o) =>
            o.side === r.side &&
            Math.min(r.offset + r.width, o.offset + o.width) >
              Math.max(r.offset, o.offset) + 1e-6 &&
            Math.min(r.bottom + r.height, o.bottom + o.height) >
              Math.max(r.bottom, o.bottom) + 1e-6,
        );
      if (outside || overlap)
        issues.push({
          type: "walls",
          index,
          code: outside ? "finish_bounds" : "finish_overlap",
          otherIndex: i,
          text: i18n.t("validation.wallFinishAdjustItsSize", {
            wall: index + 1,
            issue: outside
              ? i18n.t("validation.exceedsTheBoundary")
              : i18n.t("validation.overlaps"),
          }),
        });
    });
    if (
      !validPoint(wall.start) ||
      !validPoint(wall.end) ||
      !segmentInside(wall.start, wall.end, layout.outline)
    )
      issues.push({
        type: "walls",
        index,
        code: "wall_bounds",
        text: i18n.t("validation.wallCenterlineExceedsTheOutlineOr", {
          wall: index + 1,
        }),
      });
    if (
      layout.walls.some(
        (other, j) => j < index && collinearOverlap(wall, other),
      )
    )
      issues.push({
        type: "walls",
        index,
        code: "wall_overlap",
        text: i18n.t("validation.wallOverlapsAnotherWall", { wall: index + 1 }),
      });
    if (wallLength(wall) < 0.05)
      issues.push({
        type: "walls",
        index,
        code: "wall_length",
        text: i18n.t("validation.wallIsTooShortMoveIts", { wall: index + 1 }),
      });
  });
  layout.rooms.forEach((room, index) => {
    if (!room.polygon.every(validPoint))
      issues.push({
        type: "rooms",
        index,
        code: "room_bounds",
        text: i18n.t("validation.cornersOfAreOutOfRange", { room: room.name }),
      });
    if (simplePolygon(room.polygon))
      for (let j = 0; j < index; j++) {
        const other = layout.rooms[j];
        if (
          simplePolygon(other.polygon) &&
          overlapArea(room.polygon, other.polygon) > 1e-6
        )
          issues.push({
            type: "rooms",
            index,
            code: "room_overlap",
            otherIndex: j,
            text: i18n.t("validation.overlapsMoveAdjustBoundariesOrSplit", {
              first: room.name,
              second: other.name,
            }),
          });
      }
    if (!room.name.trim() || !simplePolygon(room.polygon))
      issues.push({
        type: "rooms",
        index,
        code: "room_shape",
        text: i18n.t("validation.hasNoNameOrACrossing", {
          room: room.name || i18n.t("versions.spaces"),
        }),
      });
    if (
      polygonArea(room.polygon) < 0.2 ||
      !polygonInside(room.polygon, layout.outline)
    )
      issues.push({
        type: "rooms",
        index,
        code: "room_floor",
        text: i18n.t("validation.floorOfIsOutsideTheOutline", {
          room: room.name,
        }),
      });
  });
  furniture.items.forEach((item, index) => {
    if (!validFurnitureDimensions(item))
      issues.push({
        type: "furniture",
        index,
        code: "furniture_dimensions",
        text: i18n.t("placement.widthAndDepthMustBe0"),
      });
    if (!validFurnitureElevation(item))
      issues.push({
        type: "furniture",
        index,
        code: "furniture_height",
        text: i18n.t("validation.furnitureElevationMustBe03"),
      });
    if (!validPoint(item))
      issues.push({
        type: "furniture",
        index,
        code: "furniture_coordinates",
        text: i18n.t("validation.furnitureExceedsThe60MCoordinate", {
          number: index + 1,
        }),
      });
    const room = layout.rooms.find((r) => r.id === item.room_id);
    if (
      !room ||
      (!item.edit_hidden &&
        (room.edit_hidden || !contains(item, room.polygon) || !fitsSpace(item)))
    )
      issues.push({
        type: "furniture",
        index,
        code: "furniture_bounds",
        text: i18n.t("validation.exceedsTheAvailableSpaceMoveResize", {
          type: furnitureNames[item.kind],
          number: index + 1,
        }),
      });
  });
  layout.openings.forEach((opening, index) => {
    const wall = layout.walls.find((w) => w.id === opening.wall_id);
    if (
      !wall ||
      opening.offset < 0 ||
      opening.offset > 60 ||
      opening.width <= 0 ||
      opening.width > 60 ||
      opening.height <= 0 ||
      opening.bottom < 0 ||
      opening.bottom > 3 ||
      opening.offset + opening.width > wallLength(wall) + 1e-6 ||
      opening.bottom + opening.height > wall.height + 1e-6
    )
      issues.push({
        type: "openings",
        index,
        code: "opening_bounds",
        text: i18n.t("validation.exceedsTheWallBoundary", {
          type: openingNames[opening.kind],
          number: index + 1,
        }),
      });
    if (
      layout.openings.some(
        (other, j) =>
          j < index &&
          other.wall_id === opening.wall_id &&
          opening.offset < other.offset + other.width - 1e-6 &&
          other.offset < opening.offset + opening.width - 1e-6,
      )
    )
      issues.push({
        type: "openings",
        index,
        code: "opening_overlap",
        text: i18n.t("validation.overlapsAnotherOpening", {
          type: openingNames[opening.kind],
          number: index + 1,
        }),
      });
  });
  (layout.lights || []).forEach((light, index) => {
    if (
      light.elevation < 0.3 || light.elevation > 4.5 ||
      light.lumens < 0 || light.lumens > 3000
    )
      issues.push({
        type: "lights",
        index,
        code: "light_parameters",
        text: i18n.t("placement.checkLightHeightAndBrightness"),
      });
    if (
      !light.name.trim() ||
      !validPoint(light) ||
      !contains(light, layout.outline)
    )
      issues.push({
        type: "lights",
        index,
        code: "light_position",
        text: i18n.t("validation.lightHasNoNameOrLies", { name: light.name }),
      });
  });
  return issues;
}

export function simplePolygon(points) {
  for (let i = 0; i < points.length; i++) {
    const a = points[(i + points.length - 1) % points.length],
      b = points[i],
      c = points[(i + 1) % points.length];
    if (
      Math.abs((a.x - b.x) * (c.y - b.y) - (a.y - b.y) * (c.x - b.x)) < 1e-9 &&
      (a.x - b.x) * (c.x - b.x) + (a.y - b.y) * (c.y - b.y) > 1e-9
    )
      return false;
  }
  if (new Set(points.map((p) => `${p.x},${p.y}`)).size !== points.length)
    return false;
  const cross = (a, b, c) =>
    (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  for (let i = 0; i < points.length; i++)
    for (let j = i + 2; j < points.length; j++) {
      if (i === 0 && j === points.length - 1) continue;
      const a = points[i],
        b = points[(i + 1) % points.length],
        c = points[j],
        d = points[(j + 1) % points.length];
      if (
        Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)) >
          Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) + 1e-7 ||
        Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)) >
          Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) + 1e-7
      )
        continue;
      if (
        cross(a, b, c) * cross(a, b, d) <= 0 &&
        cross(c, d, a) * cross(c, d, b) <= 0
      )
        return false;
    }
  return true;
}

// 草稿允许暂时存在几何问题，但损坏的数据结构不能进入编辑器。
export function restorableDraft(doc) {
  const point = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y);
  const polygon = (p) => Array.isArray(p) && p.length >= 3 && p.every(point);
  const l = doc?.layout,
    f = doc?.furniture;
  return !!(
    l &&
    polygon(l.outline) &&
    Array.isArray(l.rooms) &&
    l.rooms.every(
      (r) =>
        r &&
        typeof r.name === "string" &&
        typeof r.id === "string" &&
        polygon(r.polygon),
    ) &&
    Array.isArray(l.walls) &&
    l.walls.every(
      (w) =>
        w &&
        point(w.start) &&
        point(w.end) &&
        Number.isFinite(w.height) &&
        Number.isFinite(w.thickness),
    ) &&
    Array.isArray(l.openings) &&
    l.openings.every(
      (o) =>
        o &&
        Object.hasOwn(openingKeys, o.kind) &&
        l.walls.some((w) => w.id === o.wall_id) &&
        [o.offset, o.width, o.height, o.bottom].every(Number.isFinite),
    ) &&
    (l.lights === undefined ||
      (Array.isArray(l.lights) &&
        l.lights.length <= rules.maxLights &&
        l.lights.every(
          (light) =>
            light &&
            typeof light.name === "string" &&
            Object.hasOwn(lightKeys, light.kind) &&
            [
              light.x,
              light.y,
              light.elevation,
              light.lumens,
              light.temperature,
            ].every(Number.isFinite),
        ))) &&
    Array.isArray(f?.items) &&
    f.items.every(
      (i) =>
        i &&
        Object.hasOwn(furnitureKeys, i.kind) &&
        (i.kind !== "custom" || designIssues(i.diy).length === 0) &&
        (i.kind !== "model" ||
          (!i.asset_id && whiteTemplates[i.white_template]?.kind === "model") ||
          /^snapshot:[a-f0-9]{64}$/.test(i.asset_id || "")) &&
        [
          i.x,
          i.y,
          i.width,
          i.depth,
          i.height,
          i.rotation,
          i.elevation ?? 0,
        ].every(Number.isFinite),
    )
  );
}

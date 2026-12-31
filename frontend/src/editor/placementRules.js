import rules from "../../../shared/space-rules.json" with { type: "json" };
import { furnitureCorners, overlapArea } from "./planShapes.js";
import { whiteFurnitureKey } from "../../../shared/white-model/templates.js";

export function withinFurnitureLimits(items, additions = []) {
  if (items.length + additions.length > rules.maxFurniture) return false;
  return (
    [...items, ...additions].reduce(
      (count, item) => count + (item.diy?.parts.length || 0),
      0,
    ) <= rules.maxDiyParts
  );
}

export function validFurnitureDimensions({ width, depth, height }) {
  return (
    [width, depth].every(
      (span) =>
        Number.isFinite(span) && span >= rules.minSpan && span <= rules.maxSpan,
    ) &&
    Number.isFinite(height) &&
    height >= rules.minHeight &&
    height <= rules.maxHeight
  );
}

export function validFurnitureElevation({ elevation, height }) {
  const bottom = elevation ?? 0;
  return (
    Number.isFinite(bottom) &&
    bottom >= 0 &&
    bottom <= rules.maxElevation &&
    bottom + height <= rules.maxTop
  );
}

export function isCountertop(item) {
  const { kinds, height, excludedTemplates } = rules.countertop;
  const top = (item.elevation || 0) + item.height;
  return (
    !item.edit_hidden &&
    kinds.includes(item.kind) &&
    top >= height[0] &&
    top <= height[1] &&
    !excludedTemplates.includes(whiteFurnitureKey(item))
  );
}

export function supportsDevice(support, device) {
  if (support.room_id !== device.room_id || !isCountertop(support))
    return false;
  const template = whiteFurnitureKey(support);
  const { width, depth } = support;
  const angle = ((support.rotation || 0) * Math.PI) / 180;
  const c = Math.cos(angle),
    s = Math.sin(angle);
  const corners = furnitureCorners(device).map((point) => {
    const dx = point.x - support.x,
      dy = point.y - support.y;
    return { x: dx * c + dy * s, y: dy * c - dx * s };
  });
  if (template === "roundTable" || template === "ovalTable")
    return corners.every(({ x, y }) => Math.hypot(x / width, y / depth) <= 0.5);
  if (
    !corners.every(
      ({ x, y }) =>
        Math.hypot(
          Math.max(0, Math.abs(x) - width / 2),
          Math.max(0, Math.abs(y) - depth / 2),
        ) <= rules.countertop.edgeTolerance,
    )
  )
    return false;
  if (template !== "cornerDesk") return true;
  const [x, y] = rules.countertop.cornerCutout;
  const cutout = [
    { x: x * width, y: y * depth },
    { x: width / 2, y: y * depth },
    { x: width / 2, y: depth / 2 },
    { x: x * width, y: depth / 2 },
  ];
  return overlapArea(corners, cutout) <= 1e-6;
}

export const heightOverlap = (a, b) =>
  Math.min((a.elevation || 0) + a.height, (b.elevation || 0) + b.height) >
  Math.max(a.elevation || 0, b.elevation || 0) + 1e-6;

// 与后端保持同一容差：餐椅可浅入桌沿，其余家具仅容许建模误差。
export function furnitureCollision(a, b) {
  if (
    a.edit_hidden ||
    b.edit_hidden ||
    a.kind === "rug" ||
    b.kind === "rug" ||
    !heightOverlap(a, b)
  )
    return false;
  const dining =
    (a.kind === "chair" && ["table", "desk"].includes(b.kind)) ||
    (b.kind === "chair" && ["table", "desk"].includes(a.kind));
  return (
    overlapArea(furnitureCorners(a), furnitureCorners(b)) >
    Math.max(
      rules.minOverlapArea,
      Math.min(a.width * a.depth, b.width * b.depth) *
        (dining ? rules.tuckedChairRatio : rules.overlapRatio),
    )
  );
}

// 草稿落定后预计算墙段，移动时按高度判断，窗洞不当作整面实墙。
export function structureObstacles(layout) {
  const parts = [];
  for (const wall of layout.walls.filter((w) => !w.edit_hidden)) {
    const dx = wall.end.x - wall.start.x,
      dy = wall.end.y - wall.start.y;
    const length = Math.hypot(dx, dy);
    if (length < 1e-6) continue;
    const openings = layout.openings.filter(
      (o) => !o.edit_hidden && o.wall_id === wall.id,
    );
    const cuts = [
      ...new Set([
        0,
        length,
        ...openings.flatMap((o) => [
          Math.max(0, Math.min(length, o.offset)),
          Math.max(0, Math.min(length, o.offset + o.width)),
        ]),
      ]),
    ].sort((a, b) => a - b);
    const polygon = (start, end, depth) =>
      furnitureCorners({
        x: wall.start.x + (dx * (start + end)) / (2 * length),
        y: wall.start.y + (dy * (start + end)) / (2 * length),
        width: end - start,
        depth,
        rotation: (Math.atan2(dy, dx) * 180) / Math.PI,
      });
    for (let i = 1; i < cuts.length; i++) {
      const start = cuts[i - 1],
        end = cuts[i],
        mid = (start + end) / 2;
      const opening = openings.find(
        (o) => mid > o.offset && mid < o.offset + o.width,
      );
      const spans = opening
        ? [
            [0, opening.bottom || 0],
            [
              (opening.bottom || 0) + (opening.height ?? 2.1),
              wall.height ?? 2.8,
            ],
          ]
        : [[0, wall.height ?? 2.8]];
      for (const [bottom, top] of spans)
        if (top > bottom + 1e-6)
          parts.push({
            polygon: polygon(start, end, wall.thickness),
            elevation: bottom,
            height: top - bottom,
            kind: "wall",
          });
    }
    for (const o of openings.filter(
      (o) =>
        ["door", "passage"].includes(o.kind) &&
        o.width > rules.doorInset * 2 + 0.05,
    ))
      parts.push({
        polygon: polygon(
          o.offset + rules.doorInset,
          o.offset + o.width - rules.doorInset,
          rules.doorClearance * 2,
        ),
        elevation: o.bottom || 0,
        height: o.height ?? 2.1,
        kind: "passage",
      });
  }
  return parts;
}

export function structureCollision(item, parts) {
  const corners = furnitureCorners(item);
  return parts.find(
    (p) =>
      heightOverlap(item, p) &&
      overlapArea(corners, p.polygon) >
        (p.kind === "passage" ? rules.doorOverlapArea : 1e-6),
  );
}

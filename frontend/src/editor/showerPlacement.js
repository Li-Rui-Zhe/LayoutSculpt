import { furnitureName } from "../library/furnitureName.js";
import rules from "../../../shared/space-rules.json" with { type: "json" };
import { i18n } from "../i18n/index.js";
import {
  furnitureCorners,
  openingPoints,
  overlapArea,
  contains,
} from "./geometry.js";

export const showerKinds = ["shower", "shower_walk_in", "shower_open"];
const local = (item, x, y) => {
  const a = (item.rotation * Math.PI) / 180;
  return {
    x: item.x + x * Math.cos(a) - y * Math.sin(a),
    y: item.y + x * Math.sin(a) + y * Math.cos(a),
  };
};
const strip = (a, b, depth) =>
  furnitureCorners({
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    width: Math.hypot(b.x - a.x, b.y - a.y),
    depth,
    rotation: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI,
  });

export function showerPlacementIssues(item, document) {
  if (item.edit_hidden || !showerKinds.includes(item.kind)) return [];
  const layout = {
    ...document.layout,
    walls: document.layout.walls.filter((w) => !w.edit_hidden),
    openings: document.layout.openings.filter((o) => !o.edit_hidden),
  };
  const issues = [],
    label = furnitureName(item) || i18n.t("placement.shower"),
    bottom = item.elevation || 0;
  if (
    Math.min(item.width, item.depth) < rules.showerMinSpan ||
    item.height < rules.showerClearHeight
  )
    issues.push(i18n.t("placement.isTooSmallMinimumWetArea", { name: label }));
  if (bottom > rules.showerMaxElevation)
    issues.push(i18n.t("placement.isTooHighPlaceItOn", { name: label }));
  if (item.kind !== "shower") {
    const mount = [-rules.showerMountHalfWidth, rules.showerMountHalfWidth].map(
      (x) => local(item, x, -item.depth / 2),
    );
    const supported = layout.walls.some((wall) => {
      const length = Math.hypot(
        wall.end.x - wall.start.x,
        wall.end.y - wall.start.y,
      );
      if (
        length < 0.001 ||
        wall.height < bottom + item.height - rules.showerMountHeightTolerance
      )
        return false;
      if (
        !mount.every((p) =>
          contains(
            p,
            strip(
              wall.start,
              wall.end,
              wall.thickness + rules.showerMountTolerance * 2,
            ),
          ),
        )
      )
        return false;
      const projected = mount.map(
        (p) =>
          ((p.x - wall.start.x) * (wall.end.x - wall.start.x) +
            (p.y - wall.start.y) * (wall.end.y - wall.start.y)) /
          length,
      );
      return !layout.openings.some(
        (o) =>
          o.wall_id === wall.id &&
          Math.min(Math.max(...projected), o.offset + o.width) >
            Math.max(Math.min(...projected), o.offset) + 0.001 &&
          Math.min(bottom + item.height, o.bottom + o.height) >
            Math.max(bottom + 0.8, o.bottom),
      );
    });
    if (!supported)
      issues.push(
        i18n.t("placement.needsASolidWallBehindThe", { name: label }),
      );
  } else {
    const panels = [
      [
        local(item, -item.width / 2, -item.depth / 2),
        local(item, item.width / 2, -item.depth / 2),
      ],
      [
        local(item, item.width / 2, -item.depth / 2),
        local(item, item.width / 2, item.depth / 2),
      ],
    ];
    if (
      layout.openings.some((o) => {
        if (
          o.kind !== "window" ||
          Math.min(bottom + item.height, o.bottom + o.height) <=
            Math.max(bottom, o.bottom)
        )
          return false;
        const wall = layout.walls.find((w) => w.id === o.wall_id);
        return (
          wall &&
          panels.some(
            ([a, b]) =>
              overlapArea(
                strip(a, b, 0.02),
                strip(...openingPoints(o, wall), wall.thickness + 0.4),
              ) > 0.0016,
          )
        );
      })
    )
      issues.push(i18n.t("placement.theSolidBackOfBlocksA", { name: label }));
  }
  if (showerEntranceBlocked(item, document))
    issues.push(i18n.t("placement.entryToIsBlockedLeaveAt", { name: label }));
  return issues;
}

export function showerEntranceBlocked(item, { layout, furniture }) {
  const half = Math.min(rules.showerEntranceHalfWidth, item.width * 0.4);
  const access = [
    [-half, item.depth / 2],
    [half, item.depth / 2],
    [half, item.depth / 2 + rules.showerEntranceDepth],
    [-half, item.depth / 2 + rules.showerEntranceDepth],
  ].map(([x, y]) => local(item, x, y));
  const wallsBlocked = layout.walls.some((wall) => {
    if (wall.edit_hidden) return false;
    const length = Math.hypot(
      wall.end.x - wall.start.x,
      wall.end.y - wall.start.y,
    );
    if (length < 0.001) return false;
    let cursor = 0;
    const holes = layout.openings
      .filter(
        (o) => !o.edit_hidden && o.wall_id === wall.id && o.kind !== "window",
      )
      .sort((a, b) => a.offset - b.offset);
    return [...holes, { offset: length, width: 0 }].some((o) => {
      const segment = openingPoints(
        { offset: cursor, width: Math.max(0, o.offset - cursor) },
        wall,
      );
      const blocked =
        o.offset > cursor &&
        overlapArea(access, strip(...segment, wall.thickness)) >
          rules.showerWallArea;
      cursor = Math.max(cursor, o.offset + o.width);
      return blocked;
    });
  });
  return (
    wallsBlocked ||
    furniture.items.some(
      (other) =>
        !other.edit_hidden &&
        other !== item &&
        other.kind !== "rug" &&
        (other.elevation || 0) < rules.showerClearHeight &&
        overlapArea(access, furnitureCorners(other)) > rules.showerObstacleArea,
    )
  );
}

export function showerProblems(document) {
  return document.furniture.items.flatMap((item, index) =>
    showerPlacementIssues(item, document).map((text) => ({
      type: "furniture",
      index,
      text,
    })),
  );
}

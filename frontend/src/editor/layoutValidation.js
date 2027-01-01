import { i18n } from "../i18n/index.js";
import {
  validFurnitureDimensions,
  validFurnitureElevation,
} from "./placementRules.js";
import { boundaryProblem } from "./balcony.js";
import { furnitureNames } from "../library/furnitureName.js";
import {
  openingNames,
  collinearOverlap,
  simplePolygon,
  polygonArea,
  overlapArea,
  contains,
  furnitureSpace,
  wallLength,
  polygonInside,
  segmentInside,
} from "./layoutGeometry.js";

const inRange = (value, min, max) =>
  Number.isFinite(value) && value >= min && value <= max;

const floorRanges = {
  floor_rotation: [-180, 180],
  floor_scale: [0.1, 10],
  floor_tile_width: [0.05, 3],
  floor_tile_depth: [0.05, 3],
  floor_grout: [0, 0.02],
};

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
    if (boundaryIssue) issues.push({ type: "walls", index, ...boundaryIssue });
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
    for (const [field, [min, max]] of Object.entries(floorRanges)) {
      if (room[field] !== undefined && !inRange(room[field], min, max))
        issues.push({
          type: "rooms",
          index,
          code: field,
          text: i18n.t("validation." + field, { room: room.name }),
        });
    }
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
      ![opening.offset, opening.width, opening.height, opening.bottom].every(
        Number.isFinite,
      ) ||
      opening.offset < 0 ||
      opening.offset > 60 ||
      opening.width <= 0 ||
      opening.width > 60 ||
      opening.height <= 0 ||
      opening.height > 4.5 ||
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
    if (opening.angle !== undefined && !inRange(opening.angle, 0, 110))
      issues.push({
        type: "openings",
        index,
        code: "opening_angle",
        text: i18n.t("validation.doorSwingMustBe0110"),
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
      (light.elevation !== undefined && !inRange(light.elevation, 0.3, 4.5)) ||
      (light.lumens !== undefined && !inRange(light.lumens, 0, 3000))
    )
      issues.push({
        type: "lights",
        index,
        code: "light_parameters",
        text: i18n.t("placement.checkLightHeightAndBrightness"),
      });
    if (
      light.temperature !== undefined &&
      ![2700, 3000, 4000, 6500].includes(light.temperature)
    )
      issues.push({
        type: "lights",
        index,
        code: "light_temperature",
        text: i18n.t("validation.lightTemperature"),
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

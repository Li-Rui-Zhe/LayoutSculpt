import { localError } from "../apiErrors.js";
import { i18n, localizedLabels } from "../i18n/index.js";
export const boundaryKeys = {
  wall: "structure.solidWall",
  parapet: "structure.solidParapet",
  glass_railing: "structure.glassRailing",
  glazing: "structure.enclosedBalconyGlazing",
};
export const boundaryNames = localizedLabels(boundaryKeys);

export const balconyNames = localizedLabels({
  unknown: "live.needsReview",
  open: "structure.openBalcony",
  enclosed: "structure.enclosedBalcony",
});
export const isGlassBoundary = (wall) =>
  ["glass_railing", "glazing"].includes(wall.boundary_type);

function validWallDimensions({ height, thickness }) {
  return (
    Number.isFinite(height) &&
    height >= 0.3 &&
    height <= 4.5 &&
    Number.isFinite(thickness) &&
    thickness >= 0.06 &&
    thickness <= 0.6
  );
}

export function changeBoundary(document, index, type, dimensions = {}) {
  if (!Object.hasOwn(boundaryNames, type))
    throw localError("structure.chooseAValidEnclosure");
  const next = structuredClone(document),
    wall = next.layout.walls[index];
  if (!wall) throw localError("structure.missingEnclosureSegment");
  if (wall.edit_locked) throw localError("structure.unlockThisWallFirst");
  if (
    (wall.boundary_type || "wall") === type &&
    !Object.keys(dimensions).length
  )
    return next;
  if (wall.load_bearing)
    throw localError("structure.verifyLoadBearingStatusBeforeConverting");
  const previous = wall.boundary_type || "wall";
  wall.boundary_type = type;
  wall.sill_height = type === "glass_railing" ? 0.15 : 0;
  if (["parapet", "glass_railing"].includes(type)) wall.height = 1.1;
  else if (["parapet", "glass_railing"].includes(previous))
    wall.height = Math.max(2.7, wall.height);
  if (type === "glazing" && wall.height < 2) wall.height = 2.7;
  for (const key of ["height", "thickness", "sill_height"])
    if (dimensions[key] !== undefined) wall[key] = dimensions[key];
  if (!validWallDimensions(wall))
    throw localError("structure.enclosureHeightMustBe030");
  if (
    isGlassBoundary(wall) &&
    (!Number.isFinite(wall.sill_height) ||
      wall.sill_height < 0 ||
      wall.sill_height >= wall.height)
  )
    throw localError("structure.theGlassBaseMustBeBelow");
  const openings = next.layout.openings.filter((o) => o.wall_id === wall.id);
  if (openings.some((o) => o.edit_locked))
    throw localError("structure.checkAndUnlockDoorsWindowsOr");
  if (type === "glass_railing" && openings.length)
    throw localError("structure.adjustOpeningsOrSplitTheWall");
  if (openings.some((o) => o.bottom + o.height > wall.height + 1e-6))
    throw localError("structure.loweringWouldCutThroughOpeningsAdjust");
  if (
    (wall.finish_regions || []).some(
      (r) => r.bottom + r.height > wall.height + 1e-6,
    )
  )
    throw localError("structure.loweringWouldCutThroughAFinish");
  return next;
}

export function boundaryProblem(wall, openings) {
  if (!validWallDimensions(wall))
    return {
      code: "wall_dimensions",
      text: i18n.t("structure.enclosureHeightMustBe030"),
    };
  if (!Object.hasOwn(boundaryNames, wall.boundary_type || "wall"))
    return {
      code: "boundary_type",
      text: i18n.t("structure.invalidEnclosureType"),
    };
  if (!isGlassBoundary(wall)) return null;
  if (wall.load_bearing)
    return {
      code: "boundary_bearing",
      text: i18n.t("structure.cannotDirectlyConvertALoadBearing"),
    };
  const sill = wall.sill_height ?? 0;
  if (!Number.isFinite(sill) || sill < 0 || sill >= wall.height)
    return {
      code: "boundary_sill",
      text: i18n.t("structure.theGlassBaseMustBeBelow"),
    };
  if (
    wall.boundary_type === "glass_railing" &&
    openings.some((o) => o.wall_id === wall.id)
  )
    return {
      code: "boundary_opening",
      text: i18n.t("structure.splitTheWallFirstGlassRailings"),
    };
  return null;
}

export function boundaryProblems(wall, openings) {
  return boundaryProblem(wall, openings)?.text ?? null;
}

export function boundaryFrameParts(wall, openings = []) {
  if (!isGlassBoundary(wall)) return [];
  const length = Math.hypot(
    wall.end.x - wall.start.x,
    wall.end.y - wall.start.y,
  );
  const bottom = wall.sill_height || 0,
    top = wall.height;
  const bar = Math.min(0.025, (top - bottom) / 4, length / 4);
  const count = Math.max(1, Math.ceil(length / 1.2));
  const offsets = [
    ...new Set([
      0,
      length,
      ...Array.from(
        { length: count - 1 },
        (_, i) => (length * (i + 1)) / count,
      ),
      ...openings.flatMap((o) => [o.offset, o.offset + o.width]),
    ]),
  ].sort((a, b) => a - b);
  const parts = [];
  for (let i = 1; i < offsets.length; i++) {
    const a = offsets[i - 1],
      b = offsets[i];
    for (const [low, high] of [
      [bottom, bottom + bar],
      [top - bar, top],
    ]) {
      if (
        !openings.some(
          (o) =>
            o.offset < (a + b) / 2 &&
            (a + b) / 2 < o.offset + o.width &&
            o.bottom < high &&
            o.bottom + o.height > low,
        )
      )
        parts.push([a, b, low, high]);
    }
  }
  for (const offset of offsets) {
    const a = Math.max(0, offset - bar / 2),
      b = Math.min(length, offset + bar / 2);
    let low = bottom;
    for (const o of [...openings].sort((a, b) => a.bottom - b.bottom)) {
      if (o.offset + 1e-6 < offset && offset < o.offset + o.width - 1e-6) {
        if (o.bottom > low) parts.push([a, b, low, Math.min(top, o.bottom)]);
        low = Math.max(low, o.bottom + o.height);
      }
    }
    if (top > low) parts.push([a, b, low, top]);
  }
  return parts;
}

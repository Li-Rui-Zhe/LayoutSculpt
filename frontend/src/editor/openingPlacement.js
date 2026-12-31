import rules from "../../../shared/space-rules.json" with { type: "json" };
import { i18n } from "../i18n/index.js";
import { round, wallLength } from "./geometry.js";

// Use the actual free wall segments. Default padding is a placement preference,
// not a hidden minimum that rejects an otherwise valid opening.
export function openingGaps(layout, wall) {
  if (!wall) return [];
  const length = wallLength(wall);
  const occupied = layout.openings
    .filter((opening) => opening.wall_id === wall.id)
    .map((opening) => [
      Math.min(length, Math.max(0, opening.offset)),
      Math.max(0, Math.min(length, opening.offset + opening.width)),
    ])
    .filter(([start, end]) => end > start)
    .sort((a, b) => a[0] - b[0]);
  const gaps = [];
  let cursor = 0;
  for (const [start, end] of occupied) {
    if (start > cursor) gaps.push({ start: round(cursor), end: round(start) });
    cursor = Math.max(cursor, end);
  }
  if (cursor < length) gaps.push({ start: round(cursor), end: round(length) });
  return gaps;
}

export function openingPosition(layout, wall, width) {
  const gap = openingGaps(layout, wall).find(
    (gap) => gap.end - gap.start + 1e-6 >= width,
  );
  return gap
    ? round(
        gap.start +
          Math.min(0.05, Math.max(0, (gap.end - gap.start - width) / 2)),
      )
    : 0;
}

export function validateOpening(layout, opening) {
  const errors = [];
  const wall = layout.walls.find((wall) => wall.id === opening.wall_id);
  if (!wall) return [i18n.t("validation.selectAMountingWallFirst")];
  if (wall.edit_locked || wall.load_bearing)
    errors.push(i18n.t("validation.lockedWall"));
  if (wall.boundary_type === "glass_railing")
    errors.push(i18n.t("validation.glassRailingsCannotTakeOpeningsChoose"));
  if (layout.openings.length >= rules.maxOpenings)
    errors.push(i18n.t("live.openingLimit"));
  if (!["door", "window", "passage"].includes(opening.kind))
    errors.push(i18n.t("validation.selectAValidOpeningType"));
  const { offset, width, height, bottom } = opening;
  if (![offset, width, height, bottom].every(Number.isFinite))
    return [...errors, i18n.t("validation.enterWidthHeightAndPosition")];
  if (width < 0.1 || width > 60)
    errors.push(i18n.t("validation.widthMustBe0160"));
  if (height < 0.1 || height > 4.5)
    errors.push(i18n.t("validation.heightMustBe014"));
  if (bottom < 0 || bottom > 3)
    errors.push(i18n.t("validation.sillHeightMustBe03"));
  if (offset < 0 || offset > 60 || offset + width > wallLength(wall) + 1e-6)
    errors.push(
      i18n.t("validation.openingExceedsTheWallAdjustWidth", {
        length: round(wallLength(wall)),
      }),
    );
  if (bottom + height > wall.height + 1e-6) {
    const maxSill = Math.floor((wall.height - height + 1e-6) * 1000) / 1000;
    const hint =
      opening.kind === "window" && maxSill >= 0
        ? i18n.t("validation.atThisWindowHeightTheSill", {
            height: Math.min(3, maxSill),
          })
        : i18n.t("validation.lowerTheOpeningOrChooseA");
    errors.push(
      i18n.t("validation.openingExceedsTheWallHeightOf", {
        height: wall.height,
        suggestion: hint,
      }),
    );
  }
  if (
    layout.openings.some(
      (item) =>
        item.wall_id === wall.id &&
        offset < item.offset + item.width - 1e-6 &&
        offset + width > item.offset + 1e-6,
    )
  )
    errors.push(i18n.t("validation.overlapsAnotherOpeningAdjustPositionOr"));
  if (
    opening.kind === "door" &&
    opening.door_leaf !== false &&
    (!Number.isFinite(opening.angle) ||
      opening.angle < 0 ||
      opening.angle > 110)
  )
    errors.push(i18n.t("validation.doorSwingMustBe0110"));
  return errors;
}

import { localError } from "../apiErrors.js";
import { i18n } from "../i18n/index.js";
import { lockedChangeKey } from "./objectIdentity.js";

export const referenceLength = (wall) =>
  Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
export function differentDirection(a, b) {
  const length = referenceLength(a) * referenceLength(b);
  return (
    length > 0 &&
    Math.abs(
      (a.end.x - a.start.x) * (b.end.y - b.start.y) -
        (a.end.y - a.start.y) * (b.end.x - b.start.x),
    ) /
      length >=
      0.5
  );
}

export function dimensionStatus(layout) {
  const basis = layout.dimension_basis;
  if (basis?.source === "user_reference" && basis.anchors?.length) {
    const stale = basis.anchors.some((a) => {
      const wall = layout.walls.find((w) => w.id === a.wall_id);
      return !wall || Math.abs(referenceLength(wall) / a.meters - 1) > 0.02;
    });
    return {
      label: stale
        ? i18n.t("calibration.referenceWallChangedRecalibrate")
        : i18n.t("calibration.calibratedFromReference", {
            directions:
              basis.anchors.length > 1
                ? i18n.t("calibration.twoDirections")
                : i18n.t("calibration.oneSegment"),
            source: basis.anchors.every((a) => a.source === "measured")
              ? i18n.t("calibration.siteMeasurement")
              : i18n.t("calibration.drawing"),
          }),
      detail: i18n.t("calibration.calibrationAdjustsPlanScaleOnlyCheck"),
    };
  }
  if (basis?.source === "image_dimensions")
    return {
      label: basis.inconsistent
        ? i18n.t("calibration.inconsistentDrawingScaleReviewNeeded")
        : i18n.t("calibration.fromDrawingDimensionsUnmeasured"),
      detail: i18n.t("calibration.aiMayMisreadNumbersOrWall"),
    };
  if (basis?.source === "estimated")
    return {
      label: i18n.t("calibration.estimatedUncalibrated"),
      detail:
        layout.scale_note ||
        i18n.t("calibration.noReliableDimensionsCalibrateUsingA"),
    };
  return {
    label: i18n.t("calibration.unverified"),
    detail: i18n.t("calibration.noRecordedDimensionSourceSelectA"),
  };
}

export function furnitureSizeStatus(item) {
  const ref = item.size_reference;
  if (!ref) return i18n.t("calibration.modelSizeProductUnverified");
  if (
    ["width", "depth", "height"].some(
      (k) => Math.abs(item[k] - ref[k]) > 0.00001,
    )
  )
    return i18n.t("calibration.dimensionsChangedVerifyAgain");
  return ref.source === "measured"
    ? i18n.t("calibration.userEnteredMeasurements")
    : i18n.t("calibration.userEnteredProductDimensions");
}

export function calibrate(document, measured, actual, options = {}) {
  if (
    ![measured, actual].every((v) => Number.isFinite(v) && v > 0) ||
    actual > 60
  )
    throw localError("calibration.enterAReferenceLengthAbove0");
  const ratio = actual / measured;
  if (ratio < 0.1 || ratio > 10)
    throw localError("calibration.scaleMustBe0110");
  const wall =
    options.wallId &&
    document.layout.walls.find((w) => w.id === options.wallId);
  if (
    options.wallId &&
    (!wall || Math.abs(referenceLength(wall) - measured) > 0.00001)
  )
    throw localError("calibration.referenceWallChangedSelectItAgain");
  const anchors = wall
    ? [
        {
          wall_id: wall.id,
          meters: actual,
          source: options.source === "measured" ? "measured" : "drawing",
        },
      ]
    : [];
  if (options.secondWallId) {
    const second = document.layout.walls.find(
      (w) => w.id === options.secondWallId,
    );
    if (!wall || !second || !differentDirection(wall, second))
      throw localError("calibration.selectAWallInAnotherDirection");
    const value = options.secondActual;
    if (!Number.isFinite(value) || value <= 0 || value > 60)
      throw localError("calibration.enterTheSecondReferenceLength");
    const error = Math.abs((referenceLength(second) * ratio) / value - 1);
    if (error > 0.02)
      throw localError("calibration.scalesDifferByCalibrationPausedCheck", {
        percent: (error * 100).toFixed(1),
      });
    anchors.push({
      wall_id: second.id,
      meters: value,
      source: anchors[0].source,
    });
  }
  const next = structuredClone(document);
  const point = (p) => {
    p.x *= ratio;
    p.y *= ratio;
  };
  next.layout.outline.forEach(point);
  next.layout.rooms.forEach((r) => r.polygon.forEach(point));
  next.layout.walls.forEach((w) => {
    point(w.start);
    point(w.end);
    w.thickness *= ratio;
    for (const region of w.finish_regions || []) {
      region.offset *= ratio;
      region.width *= ratio;
    }
  });
  next.layout.openings.forEach((o) => {
    o.offset *= ratio;
    o.width *= ratio;
  });
  (next.layout.lights || []).forEach(point);
  // 家具不随房屋拉伸；已绑定的桌面物品保留相对位置。
  const old = new Map(
    document.furniture.items
      .filter((f) => f.edit_id)
      .map((f) => [f.edit_id, f]),
  );
  const moved = new Map();
  const move = (f, seen = new Set()) => {
    if (moved.has(f)) return;
    if (seen.has(f))
      throw localError("calibration.removeCircularFurnitureLinksFirst");
    seen.add(f);
    const before = old.get(f.edit_id),
      parent = next.furniture.items.find(
        (p) => p.edit_id && p.edit_id === f.parent_furniture_id,
      );
    const prior = parent && old.get(parent.edit_id);
    if (before && parent && prior) {
      move(parent, seen);
      f.x = parent.x + before.x - prior.x;
      f.y = parent.y + before.y - prior.y;
    } else point(f);
    moved.set(f, true);
  };
  next.furniture.items.forEach((f) => move(f));
  (next.layout.presentation_layers || []).forEach((layer) => {
    const parent = next.furniture.items.find(
      (p) => p.edit_id && p.edit_id === layer.parent_furniture_id,
    );
    const prior = parent && old.get(parent.edit_id);
    if (prior) {
      layer.x += parent.x - prior.x;
      layer.y += parent.y - prior.y;
    } else point(layer);
  });
  const points = [
    ...next.layout.outline,
    ...next.layout.rooms.flatMap((r) => r.polygon),
    ...next.layout.walls.flatMap((w) => [w.start, w.end]),
    ...(next.layout.lights || []),
    ...next.furniture.items,
    ...(next.layout.presentation_layers || []),
  ];
  if (
    points.some(
      (p) => ![p.x, p.y].every((v) => Number.isFinite(v) && Math.abs(v) <= 60),
    )
  )
    throw localError("calibration.calibrationWouldMoveObjectsBeyond60");
  if (next.layout.walls.some((w) => w.thickness < 0.06 || w.thickness > 0.6))
    throw localError("calibration.wallThicknessWouldExceed660");
  if (
    next.layout.openings.some((o) => o.offset > 60 || o.width > 60) ||
    next.layout.walls.some((w) =>
      (w.finish_regions || []).some(
        (r) => r.width < 0.05 || r.width > 60 || r.offset > 60,
      ),
    )
  )
    throw localError("calibration.openingOrFinishDimensionsWouldExceed");
  const violation = lockedChangeKey(document, next);
  if (violation)
    throw localError(
      "calibration.calibrationBlockedUnlockAffectedObjectsFirst",
      (t) => ({ reason: t(violation) }),
    );
  next.layout.dimension_basis = {
    source: anchors.length ? "user_reference" : "unknown",
    anchors,
    inconsistent: false,
  };
  next.layout.scale_note = i18n.t("calibration.userCalibratedPlanMMFurniture", {
    before: measured.toFixed(3),
    after: actual.toFixed(3),
  });
  return next;
}

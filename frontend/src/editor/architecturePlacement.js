import { localError } from "../apiErrors.js";
import rules from "../../../shared/space-rules.json" with { type: "json" };
import { architectureLabel } from "../library/architectureLabels.js";
import lights from "../library/lights.en.json" with { type: "json" };
import { i18n } from "../i18n/index.js";
import {
  applyArchitecture,
  architecturePreset,
} from "../library/architectureCatalog.js";
import { firstNewProblem, problems, round, wallLength, contains } from "./geometry.js";
import { fitOutline } from "./autoOutline.js";
import lightingCatalog from "../library/lightingCatalog.json" with { type: "json" };

export const DEFAULT_WALL_LENGTH = 2.4;

/**
 * @returns {(ReturnType<typeof architecturePreset> & { light?: false }) |
 *   (typeof lightingCatalog[number] & { light: true, opening?: never }) | null}
 */
export function placementPreset(configuration) {
  if (!configuration?.light_kind) return architecturePreset(configuration);
  const preset = lightingCatalog.find(
    (item) => item.kind === configuration.light_kind,
  );
  return preset ? { ...preset, light: true } : null;
}

export function placementName(preset) {
  if (preset.light)
    return i18n.language === "en"
      ? lights[preset.kind]?.name || preset.name
      : preset.name;
  return architectureLabel(preset, i18n.language).name;
}

function lightPlacementAt(document, configuration, point) {
  const preset = placementPreset(configuration);
  if (!preset?.light)
    return { valid: false, message: i18n.t("placement.chooseAValidLight") };
  if (!point)
    return {
      valid: false,
      message: i18n.t("placement.moveToPreviewClickToPlace"),
    };
  const fixture = {
    id: "__light_candidate__",
    name: preset.name,
    kind: preset.kind,
    x: round(point.x),
    y: round(point.y),
    elevation: configuration.elevation ?? preset.elevation,
    lumens: configuration.lumens ?? preset.lumens,
    temperature: 3000,
    enabled: true,
  };
  if (
    ![fixture.x, fixture.y, fixture.elevation, fixture.lumens].every(
      Number.isFinite,
    ) ||
    fixture.elevation < 0.3 ||
    fixture.elevation > 4.5 ||
    fixture.lumens < 0 ||
    fixture.lumens > 3000
  )
    return {
      valid: false,
      message: i18n.t("placement.checkLightHeightAndBrightness"),
    };
  const item = {
    x: fixture.x,
    y: fixture.y,
    width: 0.49,
    depth: 0.49,
    height: 0.18,
    elevation: Math.max(0, fixture.elevation - 0.09),
    rotation: 0,
  };
  if (document.layout.lights.length >= rules.maxLights)
    return { valid: false, item, message: i18n.t("placement.lightLimit") };
  if (!contains(fixture, document.layout.outline))
    return {
      valid: false,
      item,
      message: i18n.t("placement.placeLightsInsideTheLayout"),
    };
  const next = structuredClone(document);
  next.layout.lights.push(fixture);
  return {
    valid: true,
    item,
    next,
    selection: { type: "lights", index: next.layout.lights.length - 1 },
    message: i18n.t("placement.clickToPlaceDragOrAdjust", {
      name: placementName(preset),
    }),
  };
}

export function nearestArchitectureWall(layout, point) {
  let best = null;
  for (const wall of layout.walls) {
    if (wall.edit_hidden || (point.wallId && wall.id !== point.wallId))
      continue;
    const length = wallLength(wall);
    if (length < 0.05) continue;
    const dx = (wall.end.x - wall.start.x) / length;
    const dy = (wall.end.y - wall.start.y) / length;
    const along = Math.max(
      0,
      Math.min(
        length,
        (point.x - wall.start.x) * dx + (point.y - wall.start.y) * dy,
      ),
    );
    const x = wall.start.x + dx * along,
      y = wall.start.y + dy * along;
    const distance = Math.hypot(point.x - x, point.y - y);
    if (!best || distance < best.distance)
      best = { wall, along, distance, dx, dy };
  }
  return best && (point.wallId || best.distance <= 0.5) ? best : null;
}

// Both editors use the same candidate and validation; hovering never writes a draft.
export function architecturePlacementAt(
  document,
  configuration,
  point,
  rotation = 0,
) {
  if (configuration?.light_kind)
    return lightPlacementAt(document, configuration, point);
  const preset = architecturePreset(configuration);
  let item = null;
  try {
    if (!preset)
      throw localError("placement.chooseAValidArchitecturalElement");
    if (!point)
      return {
        valid: false,
        message: preset.opening
          ? i18n.t("placement.moveToAWallAndClick")
          : i18n.t("placement.moveToPositionClickToPlace"),
      };
    if (![point.x, point.y, rotation].every(Number.isFinite))
      throw localError("placement.invalidPositionOrAngle");
    let next, selection;
    if (preset.opening) {
      if (document.layout.openings.length >= rules.maxOpenings)
        throw localError("live.openingLimit");
      const target = nearestArchitectureWall(document.layout, point);
      if (!target) throw localError("placement.moveNearOrClickTheMounting");
      const { wall, along, dx, dy } = target;
      const width = configuration.width ?? preset.opening.width;
      const offset = round(
        Math.max(0, Math.min(wallLength(wall) - width, along - width / 2)),
      );
      const center = offset + width / 2;
      item = {
        x: wall.start.x + dx * center,
        y: wall.start.y + dy * center,
        width,
        depth: wall.thickness + 0.02,
        height: configuration.height ?? preset.height,
        elevation: configuration.bottom ?? preset.opening.bottom,
        rotation: (Math.atan2(dy, dx) * 180) / Math.PI,
      };
      next = applyArchitecture(document, wall.id, {
        ...configuration,
        opening_ref: undefined,
        offset,
      });
      selection = { type: "openings", index: next.layout.openings.length - 1 };
    } else {
      const length = configuration.length ?? DEFAULT_WALL_LENGTH;
      if (!Number.isFinite(length) || length < 0.1 || length > 30)
        throw localError("placement.newWallSegmentsMustBe0");
      if (document.layout.walls.length >= rules.maxWalls)
        throw localError("live.wallLimit");
      const angle = (rotation * Math.PI) / 180,
        dx = (Math.cos(angle) * length) / 2,
        dy = (Math.sin(angle) * length) / 2;
      item = {
        x: point.x,
        y: point.y,
        width: length,
        depth: configuration.thickness ?? preset.thickness,
        height: configuration.height ?? preset.height,
        elevation: 0,
        rotation,
      };
      const wall = {
        id: "__architecture_candidate__",
        start: { x: round(point.x - dx), y: round(point.y - dy) },
        end: { x: round(point.x + dx), y: round(point.y + dy) },
        height: item.height,
        thickness: item.depth,
        exterior: preset.category === "balconies",
        finish: "default",
      };
      if (
        [wall.start.x, wall.start.y, wall.end.x, wall.end.y].some(
          (v) => Math.abs(v) > 60,
        )
      )
        throw localError("placement.wallEndpointsMustLieBetween60");
      next = structuredClone(document);
      next.layout.walls.push(wall);
      next = applyArchitecture(next, wall.id, configuration);
      selection = { type: "walls", index: next.layout.walls.length - 1 };
    }
    next = fitOutline(document, next);
    const issue = firstNewProblem(problems(document), problems(next));
    if (issue) throw Error(issue.text);
    return {
      valid: true,
      item,
      next,
      selection,
      message: i18n.t("placement.clickToPlaceDragOrEdit", {
        name: placementName(preset),
      }),
    };
  } catch (error) {
    if (
      item &&
      (![
        item.x,
        item.y,
        item.width,
        item.height,
        item.depth,
        item.elevation,
        item.rotation,
      ].every(Number.isFinite) ||
        Math.min(item.width, item.height, item.depth) <= 0)
    )
      item = null;
    return { valid: false, item, message: error.message, cause: error };
  }
}

export function commitArchitecturePlacement(result) {
  if (!result?.valid)
    throw result?.cause ?? (result?.message
      ? Error(result.message)
      : localError("placement.chooseAValidLocationFirst"));
  const next = structuredClone(result.next);
  const object = next.layout[result.selection.type][result.selection.index];
  if (result.selection.type === "walls")
    object.id = `manual_${crypto.randomUUID().slice(0, 12)}`;
  if (result.selection.type === "lights")
    object.id = `light_${crypto.randomUUID().slice(0, 12)}`;
  object.edit_id = crypto.randomUUID();
  return { document: next, selection: result.selection };
}

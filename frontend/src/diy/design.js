import { localError } from "../apiErrors.js";
import { textLength } from "../text.js";
import rules from "../../../shared/space-rules.json" with { type: "json" };
import { i18n, localizedLabels } from "../i18n/index.js";
export const shapes = localizedLabels({
  box: "diy.boxPanel",
  rounded_box: "diy.roundedUpholsteredPanel",
  cone: "diy.coneTaperedFoot",
  cylinder: "diy.cylinderTableLeg",
  sphere: "diy.sphereCushion",
});
export const categories = localizedLabels({
  furniture: "versions.furniture",
  wall_panel: "diy.featureWallScreen",
  decor: "diy.decorativeElement",
});
export const promptExamples = [
  {
    get name() {
      return i18n.t("diy.entryCabinet");
    },
    get text() {
      return i18n.t("diy.makeANaturalWoodEntryCabinet");
    },
  },
  {
    get name() {
      return i18n.t("diy.roundCoffeeTable");
    },
    get text() {
      return i18n.t("diy.makeASimpleRoundCoffeeTable");
    },
  },
  {
    get name() {
      return i18n.t("diy.slattedFeatureWall");
    },
    get text() {
      return i18n.t("diy.makeAFreestandingNaturalWoodFeature");
    },
  },
];
export const materialPresets = [
  {
    get name() {
      return i18n.t("diy.naturalWood");
    },
    color: "#b88755",
    roughness: 0.72,
    metallic: 0,
  },
  {
    get name() {
      return i18n.t("diy.cream");
    },
    color: "#eee5d4",
    roughness: 0.5,
    metallic: 0,
  },
  {
    get name() {
      return i18n.t("diy.forestGreen");
    },
    color: "#315e49",
    roughness: 0.48,
    metallic: 0,
  },
  {
    get name() {
      return i18n.t("diy.brass");
    },
    color: "#c5a05a",
    roughness: 0.3,
    metallic: 0.85,
  },
  {
    get name() {
      return i18n.t("diy.matteBlack");
    },
    color: "#303432",
    roughness: 0.65,
    metallic: 0.1,
  },
];

export function updatePlacedDesign(item, design, preserveSize = true) {
  const errors = designIssues(design);
  if (errors.length) throw Error(errors[0]);
  if (item?.kind !== "custom")
    throw localError("diy.onlyDiyFurnitureCanBeUpdated");
  const [width, depth, height] = designBounds(design).dimensions;
  return {
    ...structuredClone(item),
    name: design.name,
    diy: structuredClone(design),
    ...(preserveSize ? {} : { width, depth, height }),
  };
}
export function newPart(shape = "box") {
  return {
    id: crypto.randomUUID(),
    name: i18n.t("diy.newPart"),
    shape,
    x: 0,
    y: 0,
    z: 0,
    width: 0.5,
    depth: 0.4,
    height: 0.5,
    rotation: 0,
    color: "#b68b60",
    roughness: 0.6,
    metallic: 0,
  };
}
export function designBounds(design) {
  const rows = design.parts.map((p) => {
    const a = (p.rotation * Math.PI) / 180;
    const rx =
      (Math.abs(Math.cos(a)) * p.width + Math.abs(Math.sin(a)) * p.depth) / 2;
    const ry =
      (Math.abs(Math.sin(a)) * p.width + Math.abs(Math.cos(a)) * p.depth) / 2;
    return [p.x - rx, p.y - ry, p.z, p.x + rx, p.y + ry, p.z + p.height];
  });
  const low = [0, 1, 2].map((i) => Math.min(...rows.map((r) => r[i])));
  const high = [3, 4, 5].map((i) => Math.max(...rows.map((r) => r[i])));
  return {
    low,
    high,
    dimensions: high.map((v, i) => Math.max([0.1, 0.1, 0.02][i], v - low[i])),
  };
}
export function designIssues(design) {
  if (!design || !Array.isArray(design.parts))
    return [i18n.t("diy.generateOrSelectAnAssetFirst")];
  if (design.parts.some((p) => !p || typeof p !== "object"))
    return [i18n.t("diy.damagedPartDataReopenTheAsset")];
  const errors = [];
  if (
    typeof design.name !== "string" ||
    !design.name.trim() ||
    textLength(design.name) > 60
  )
    errors.push(i18n.t("diy.assetNamesMustBe160"));
  if (typeof design.category !== "string" || !Object.hasOwn(categories, design.category))
    errors.push(i18n.t("diy.chooseAnAssetCategory"));
  if (!design.parts.length || design.parts.length > rules.maxPartsPerAsset)
    errors.push(i18n.t("diy.assetPartLimit"));
  if (new Set(design.parts.map((p) => p.id)).size !== design.parts.length)
    errors.push(i18n.t("diy.partIdsMustBeUnique"));
  const limits = {
    x: [-6, 6],
    y: [-6, 6],
    z: [0, 3],
    width: [0.01, 6],
    depth: [0.01, 6],
    height: [0.01, 3],
    rotation: [-360, 360],
    roughness: [0, 1],
    metallic: [0, 1],
  };
  for (const p of design.parts) {
    if (
      typeof p.name !== "string" ||
      !p.name.trim() ||
      textLength(p.name) > 60 ||
      typeof p.id !== "string" ||
      !/^[a-zA-Z0-9_-]{1,40}$/.test(p.id) ||
      typeof p.shape !== "string" ||
      !Object.hasOwn(shapes, p.shape) ||
      (p.edit_group != null &&
        (typeof p.edit_group !== "string" || textLength(p.edit_group) > 120)) ||
      typeof p.color !== "string" ||
      !/^#[0-9a-fA-F]{6}$/.test(p.color)
    )
      errors.push(
        i18n.t("diy.invalidNameShapeIdOrColor", {
          part: p.name || i18n.t("diy.parts"),
        }),
      );
    if (
      Object.entries(limits).some(
        ([key, [min, max]]) =>
          !Number.isFinite(p[key]) || p[key] < min || p[key] > max,
      )
    )
      errors.push(
        i18n.t("diy.parametersOutOfRangeFor", {
          part: p.name || i18n.t("diy.parts"),
        }),
      );
  }
  if (
    design.parts.length &&
    designBounds(design).dimensions.some((n, i) => n > [6, 6, 3][i] + 1e-6)
  )
    errors.push(i18n.t("diy.assemblyWidthAndDepthCannotExceed"));
  return errors;
}
export function placedDesign(design, point, roomId) {
  const errors = designIssues(design);
  if (errors.length) throw Error(errors[0]);
  const [width, depth, height] = designBounds(design).dimensions;
  return {
    kind: "custom",
    name: design.name,
    room_id: roomId,
    x: point.x,
    y: point.y,
    width,
    depth,
    height,
    rotation: 0,
    diy: structuredClone(design),
  };
}

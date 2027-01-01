import { furnitureName } from "../library/furnitureName.js";
import { roomUse } from "../roomUse.js";
import { localError } from "../apiErrors.js";
import { Box3, Matrix4, Mesh, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { designFixture } from "./designFixtures.js";
import {
  templateStyles,
  whiteFurnitureCatalog,
} from "../../../shared/white-model/templates.js";

function canPreview(item) {
  const key = item.white_template;
  if (!Object.hasOwn(whiteFurnitureCatalog, key)) return false;
  const template = whiteFurnitureCatalog[key];
  return (
    template.kind === item.kind &&
    (!item.placement_surface ||
      item.placement_surface === (template.placement_surface || "floor")) &&
    [item.width, item.depth, item.height].every(
      (n) => Number.isFinite(n) && n > 0,
    ) &&
    !item.asset_id &&
    !item.source_asset_id &&
    !item.size_reference &&
    !item.edit_hidden &&
    !item.diy
  );
}

// 模板可对应多款实物。先核对用途和安装面，再选最接近原尺寸的款式。
export function designAsset(item, room, assets) {
  if (!canPreview(item)) return null;
  const key = item.white_template;
  const template = whiteFurnitureCatalog[key];
  const mount = item.placement_surface || template.placement_surface || "floor";
  const size = [item.width, item.depth, item.height];
  let best = null;
  let bestScore = Infinity;
  for (const id of templateStyles(item, room?.kind)) {
    const asset = assets.get(id);
    if (
      !asset ||
      asset.archived ||
      asset.furniture_kind !== item.kind ||
      (asset.placement_surface || "floor") !== mount ||
      asset.dimensions?.length !== 3
    )
      continue;
    const errors = asset.dimensions.map((value, i) =>
      Math.abs(Math.log(value / size[i])),
    );
    // 地毯可按占地铺开。立体物件任何一轴缩放超过 1.35 倍就保留原形。
    if (
      errors.some(
        (error) =>
          !Number.isFinite(error) || (key !== "rug" && error > Math.log(1.35)),
      )
    )
      continue;
    const score = errors.reduce((sum, value) => sum + value, 0);
    if (score < bestScore) {
      bestScore = score;
      best = asset;
    }
  }
  return best;
}

async function read(url, signal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw localError("validation.assetMissing");
  return response;
}

async function loadAsset(asset, signal) {
  const response = await read(asset.model_url, signal);
  const { scene } = await new GLTFLoader().parseAsync(
    await response.arrayBuffer(),
    "",
  );
  const box = new Box3().setFromObject(scene, true);
  const size = box.getSize(new Vector3());
  if (![...size].every((n) => Number.isFinite(n) && n > 0)) return null;
  const parts = [];
  scene.traverseVisible((node) => {
    if (!node.isMesh) return;
    // 先烘焙部件的局部旋转，再按整件尺寸缩放，避免斜腿等部件产生剪切变形。
    const geometry = node.geometry.clone().applyMatrix4(node.matrixWorld);
    parts.push({ geometry, material: node.material, name: node.name });
  });
  return { box, size, parts };
}

// 以白模本身的局部包围盒为准，保留旋转、离地高度和水龙头等突出部位。
function fitAsset(original, item, asset, model) {
  if (!model?.parts.length || !original.parent) return;
  const geometry = original.geometry;
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  const scale = box.getSize(new Vector3()).divide(model.size);
  const offset = box.min.clone().sub(model.box.min.clone().multiply(scale));
  const fit = new Matrix4().makeScale(...scale).setPosition(offset);
  if (original.matrixAutoUpdate) original.updateMatrix();
  fit.premultiply(original.matrix);
  for (const part of model.parts) {
    const mesh = new Mesh(part.geometry, part.material);
    mesh.name = original.name + "_" + part.name;
    mesh.userData = {
      ...original.userData,
      furniture_kind: item.kind,
      furniture_name: furnitureName(item),
      auto_name: item.auto_name,
      builtin_kind: asset?.catalog_kind,
      parametric_template: asset ? undefined : item.white_template,
      placement_surface: asset?.placement_surface || item.placement_surface,
    };
    fit.decompose(mesh.position, mesh.quaternion, mesh.scale);
    original.parent.add(mesh);
  }
  original.removeFromParent();
}

// 只处理 3D 工作区的显示副本。保存、白模取景和历史全景仍使用同一份布局。
export async function applyDesignFurniture(scene, layoutSource, signal) {
  if (!layoutSource || signal?.aborted) return;
  const originals = [];
  scene.traverseVisible((mesh) => {
    const data = mesh.userData;
    if (
      mesh.isMesh &&
      data.white_template &&
      Number.isInteger(data.furniture_index) &&
      !data.asset_id &&
      !data.diy_part_id &&
      !data.builtin_kind &&
      !data.parametric_template
    )
      originals.push(mesh);
  });
  if (!originals.length) return;
  const timeout = AbortSignal.timeout(8000);
  const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const json = async (url) => (await read(url, deadline)).json();
  const [source, library] = await Promise.all([
    typeof layoutSource === "string" ? json(layoutSource) : layoutSource,
    json("/api/library/assets"),
  ]).catch(() => []);
  // 编辑器传完整草稿，已保存项目传平铺的布局。两者共用房间用途和家具选款。
  const layout = source?.layout ?? source;
  const furniture = source?.layout ? source.furniture?.items : source?.furniture;
  if (!Array.isArray(library?.items) || !Array.isArray(furniture))
    return;
  const assets = new Map(
    library.items
      .filter(
        (asset) =>
          asset.source === "builtin" &&
          asset.placeable &&
          asset.catalog_kind &&
          asset.model_url?.startsWith("/api/library/files/"),
      )
      .map((asset) => [asset.catalog_kind, asset]),
  );
  const rooms = new Map(
    layout.rooms?.map((room) => [
      room.id,
      { ...room, kind: roomUse(layout, room) },
    ]),
  );
  const loads = new Map();
  await Promise.all(
    originals.map(async (mesh) => {
      const data = mesh.userData;
      const item = furniture[data.furniture_index];
      if (
        item?.white_template !== data.white_template ||
        item.room_id !== data.room_id ||
        (data.furniture_kind && data.furniture_kind !== item.kind)
      )
        return;
      const asset = designAsset(item, rooms.get(item.room_id), assets);
      if (!asset) {
        if (!signal?.aborted && canPreview(item))
          fitAsset(mesh, item, null, designFixture(item));
        return;
      }
      if (!loads.has(asset))
        loads.set(
          asset,
          loadAsset(asset, deadline).catch(() => null),
        );
      const model = await loads.get(asset);
      if (!signal?.aborted) fitAsset(mesh, item, asset, model);
    }),
  );
}

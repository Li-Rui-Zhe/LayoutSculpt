import { Group, Mesh } from "three";
import { planOrigin } from "../editor/liveModel.js";
import {
  whiteFurnitureCatalog,
  whiteFurnitureGeometry,
  whiteFurnitureKey,
} from "../../../shared/white-model/geometry.js";

/**
 * 家具编号对应同次导出的布局。只替换已找齐且身份吻合的实例。
 * @param {true | "v2" | "v3" | "v4"} [version] true 使用当前模板。
 */
export function whiteFurnitureInstances(
  model,
  layout,
  material,
  version = true,
) {
  const group = new Group();
  const originals = [];
  const geometries = new Map();
  group.name = "white-model-furniture";
  group.visible = false;
  if (layout?.outline?.length && Array.isArray(layout.furniture)) {
    const origin = planOrigin({ layout });
    const objects = new Map();
    const attachments = new Map();
    model.traverseVisible((node) => {
      if (!node.isMesh) return;
      let owner = node;
      while (owner && owner.userData.furniture_index == null)
        owner = owner.parent;
      if (!owner) {
        const target = layout.furniture_attachments?.[node.name];
        if (
          Number.isInteger(target) &&
          node.userData.decoration_kind &&
          !node.userData.structure_kind &&
          !node.userData.opening_kind &&
          !node.userData.wall_id
        ) {
          if (!attachments.has(target)) attachments.set(target, []);
          attachments.get(target).push(node);
        }
        return;
      }
      const data = owner.userData,
        index = data.furniture_index;
      if (!objects.has(index)) objects.set(index, []);
      objects.get(index).push({ node, data });
    });
    for (const [index, meshes] of objects) {
      const item = layout.furniture[index];
      // 新导出的白模已包含同一套几何和区域图标记，直接复用，避免重复建模。
      if (
        item?.white_template &&
        meshes.every(({ data }) => data.white_template === item.white_template)
      )
        continue;
      const key = whiteFurnitureKey(item, version === "v2", version !== true);
      if (
        !key ||
        meshes.some(
          ({ data }) =>
            data.room_id !== item.room_id ||
            (data.furniture_kind && data.furniture_kind !== item.kind) ||
            (data.builtin_kind &&
              data.builtin_kind !== item.kind &&
              data.builtin_kind !== item.panorama_asset?.catalog_kind) ||
            data.diy_part_id ||
            (data.asset_id?.startsWith("snapshot:") &&
              data.asset_id !== item.asset_id),
        )
      )
        continue;
      const { width, depth, height, x, y, rotation, elevation = 0 } = item;
      if (
        ![x, y, rotation, elevation, origin.x, origin.y].every(Number.isFinite)
      )
        continue;
      // 单槽柜外廓包含龙头，白模按台面高度另建龙头。
      const top = key === "sinkCounter" && item.panorama_asset?.catalog_kind === "counter_sink"
        ? height * 0.75
        : height;
      const cacheKey = [key, width, depth, top].join(",");
      let geo = geometries.get(cacheKey);
      if (!geo) {
        geo = whiteFurnitureGeometry(
          key,
          width,
          depth,
          top,
          version === "v3",
        );
        if (!geo) continue;
        geometries.set(cacheKey, geo);
      }
      const mesh = new Mesh(geo, material);
      mesh.name = key;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.userData = {
        furniture_index: index,
        furniture_kind: item.kind,
        guide_kind: whiteFurnitureCatalog[key].guide,
        furniture_name: item.name,
        room_id: item.room_id,
      };
      mesh.position.set(x - origin.x, 0.035 + elevation, y - origin.y);
      mesh.rotation.y = (-rotation * Math.PI) / 180;
      group.add(mesh);
      for (const { node } of meshes) originals.push(node);
      for (const node of attachments.get(index) || []) originals.push(node);
    }
  }
  model.add(group);
  return {
    set(enabled) {
      if (!originals.length || group.visible === enabled) return false;
      group.visible = enabled;
      for (const mesh of originals) mesh.visible = !enabled;
      return true;
    },
    dispose() {
      this.set(false);
      group.removeFromParent();
      for (const geo of geometries.values()) geo.dispose();
    },
  };
}

// 只在生图取景副本上启用。轮廓来自实际构件，移动、镜像和家具编号均沿用原节点。
import { Vector3 } from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

const basicParts = {
  sofa: { 沙发座: 0.085, 沙发背: 0.075, 沙发扶手: 0.065 },
  bed: { 床架: 0.025, 床垫: 0.065, 床头: 0.035, 枕头: 0.085 },
  table: { 桌面: 0.015 },
  chair: { 座面: 0.023, 椅背: 0.019 },
};

// 精细素材沿用承托、圆桌面、弧面椅背及左右贵妃位，仅消隐已知装饰。
const trim = {
  bed: new Set(["床垫滚边", "枕套包边", "床尾织物搭毯", "翻折被沿"]),
  sofa: new Set(["坐垫缝线", "抱枕"]),
};

export function panoramaFurniture(model) {
  const changes = [];
  const shapes = new Map();
  model.traverseVisible((mesh) => {
    if (!mesh.isMesh) return;
    const data = mesh.userData;
    const kind = data.furniture_kind;
    if (
      !Object.hasOwn(basicParts, kind) ||
      !Number.isInteger(data.furniture_index)
    )
      return;
    if (data.panorama_part) {
      if (trim[kind]?.has(data.panorama_part))
        changes.push({ mesh, hide: true });
      return;
    }
    if (data.asset_id || data.diy_part_id) return;
    // 历史基础 GLB 没有构件标签，生成器的固定节点名可精确标识方形原件。
    const name = /^(\D+)_\d+$/.exec(mesh.name)?.[1];
    const radius = basicParts[kind][name];
    if (!Number.isFinite(radius)) return;
    const original = mesh.geometry;
    if (!original.boundingBox) original.computeBoundingBox();
    const size = original.boundingBox.getSize(new Vector3());
    const center = original.boundingBox.getCenter(new Vector3());
    const edge = Math.min(radius, 0.47 * Math.min(size.x, size.y, size.z));
    if (!(edge > 0)) return;
    const key = [...size.toArray(), ...center.toArray(), edge].join(",");
    let shape = shapes.get(key);
    if (!shape) {
      shape = new RoundedBoxGeometry(size.x, size.y, size.z, 2, edge);
      shape.translate(center.x, center.y, center.z);
      shapes.set(key, shape);
    }
    changes.push({ mesh, original, shape });
  });
  let active = false;
  return {
    set(enabled) {
      if (active === enabled || !changes.length) return false;
      active = enabled;
      for (const { mesh, hide, shape, original } of changes) {
        if (hide) mesh.visible = !enabled;
        else mesh.geometry = enabled ? shape : original;
      }
      return true;
    },
    dispose() {
      this.set(false);
      for (const shape of shapes.values()) shape.dispose();
    },
  };
}

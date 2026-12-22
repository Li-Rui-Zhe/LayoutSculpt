import * as THREE from "three";
import { furnitureRoom } from "../../../shared/white-model/templates.js";
import { panoramaFurnitureInfo } from "./panoramaSemantics.js";

const anchorKinds = new Set(["table", "sofa", "bed", "counter", "armchair"]);

// 以生图区域图为准。窗玻璃在区域图上标为窗，不能借用窗后的家具参考。
export function panoramaSightline(model) {
  const occluders = [];
  const ray = new THREE.Raycaster();
  model.updateMatrixWorld(true);
  model.traverseVisible((mesh) => {
    const data = mesh.userData;
    if (mesh.isMesh && !data.cutaway_only && !data.fixture_visual_placeholder)
      occluders.push(mesh);
  });
  return (eye, index, bounds) => {
    const center = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3());
    // 桌面、椅背、沙发扶手可能偏离包围盒中心。射线必须击中对应实物，
    // 保留实际可见方向，避免只露出一侧时仍把参考点标在前景遮挡物上。
    ray.far = center.distanceTo(eye) + size.length() / 2;
    for (const [x, y, z] of [
      [0, 0, 0],
      [0, 0.45, 0],
      [0, 0.2, 0],
      [-0.32, 0, 0],
      [0.32, 0, 0],
      [0, 0, -0.32],
      [0, 0, 0.32],
    ]) {
      const point = center
        .clone()
        .add(new THREE.Vector3(x, y, z).multiply(size));
      ray.set(eye, point.clone().sub(eye).normalize());
      const hit = ray.intersectObjects(occluders, false)[0];
      if (
        hit &&
        (hit.object === index || hit.object.userData.furniture_index === index)
      )
        return hit.point;
    }
    return null;
  };
}

export function panoramaObjects(model, layout, rooms = []) {
  const objects = new Map();
  const names = new Map(rooms.map((room) => [room.id, furnitureRoom(room)]));
  for (const room of layout?.rooms || []) names.set(room.id, furnitureRoom(room));
  model.traverseVisible((mesh) => {
    if (!mesh.isMesh || mesh.userData.cutaway_only) return;
    const d = mesh.userData;
    if (!d.room_id || (d.furniture_index == null && !d.furniture_name)) return;
    // 无编号的旧物件只在本房间标出，不合并同名物件或借给相邻房间。
    const index = d.furniture_index ?? mesh;
    let item = objects.get(index);
    if (!item) {
      const source = Number.isInteger(index)
        ? layout?.furniture?.[index]
        : null;
      item = {
        index,
        ...panoramaFurnitureInfo(d, source, names.get(d.room_id)),
        room: d.room_id,
        bounds: new THREE.Box3(),
      };
      objects.set(item.index, item);
    }
    item.bounds.expandByObject(mesh);
  });
  return objects;
}

export function panoramaAnchorFinder(
  model,
  visiblePoint = panoramaSightline(model),
  objects = panoramaObjects(model),
) {
  const surfaces = [...objects.values()].filter((item) =>
    ["table", "desk", "counter"].includes(item.kind),
  );
  const seats = new Map();
  for (const chair of objects.values()) {
    if (
      chair.kind !== "chair" ||
      !Number.isInteger(chair.index) ||
      /工作椅|办公椅|吧椅|转椅/.test(chair.guideLabel || chair.label)
    )
      continue;
    const center = chair.bounds.getCenter(new THREE.Vector3());
    let nearest,
      distance = 0.9;
    for (const surface of surfaces) {
      if (surface.room !== chair.room) continue;
      const { min, max } = surface.bounds;
      const gap = Math.hypot(
        Math.max(min.x - center.x, 0, center.x - max.x),
        Math.max(min.z - center.z, 0, center.z - max.z),
      );
      if (gap < distance) {
        nearest = surface;
        distance = gap;
      }
    }
    if (nearest?.kind !== "table") continue;
    if (!seats.has(nearest.index)) seats.set(nearest.index, []);
    seats.get(nearest.index).push(center);
  }
  return (eye, rotation) => {
    const visible = [];
    for (const { index, kind, room, bounds } of objects.values()) {
      if (!Number.isInteger(index) || index < 0 || !anchorKinds.has(kind))
        continue;
      const center = bounds.getCenter(new THREE.Vector3());
      const size = bounds.getSize(new THREE.Vector3());
      const direction = center.clone().sub(eye);
      const span = THREE.MathUtils.radToDeg(
        2 * Math.atan2(Math.max(size.x, size.z) / 2, direction.length()),
      );
      if (span < 7 || direction.length() > 14) continue;
      const point = visiblePoint(eye, index, bounds);
      if (!point) continue;
      const chairs = seats.get(index) || [];
      visible.push({
        index,
        kind,
        room,
        ...imagePoint(point.sub(eye), rotation),
        ...(chairs.length && chairs.length <= 12
          ? {
              seats: chairs.map((p) =>
                imagePoint(p.clone().sub(eye), rotation),
              ),
            }
          : {}),
        span: Math.round(span),
      });
    }
    return visible.sort((a, b) => b.span - a.span).slice(0, 12);
  };
}

function imagePoint(direction, rotation) {
  const yaw = Math.atan2(direction.z, direction.x) - rotation;
  const pitch = Math.atan2(direction.y, Math.hypot(direction.z, direction.x));
  return {
    x: Math.round(
      (0.5 + Math.atan2(Math.sin(yaw), Math.cos(yaw)) / (2 * Math.PI)) * 100,
    ),
    y: Math.round((0.5 - pitch / Math.PI) * 100),
  };
}

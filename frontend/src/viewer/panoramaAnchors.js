import * as THREE from "three";

const anchorKinds = new Set(["table", "sofa", "bed", "counter", "armchair"]);

// 复用整屋家具编号。相邻关系不能证明看得到，需从本次眼点检查遮挡。
export function panoramaAnchorFinder(model) {
  const objects = new Map(),
    occluders = [];
  model.updateMatrixWorld(true);
  model.traverseVisible((mesh) => {
    if (!mesh.isMesh || mesh.userData.cutaway_only) return;
    const d = mesh.userData;
    if (!d.opening_glass && !d.fixture_visual_placeholder) occluders.push(mesh);
    if (
      !Number.isInteger(d.furniture_index) ||
      (!anchorKinds.has(d.furniture_kind) &&
        !["chair", "desk"].includes(d.furniture_kind)) ||
      !d.room_id
    )
      return;
    let item = objects.get(d.furniture_index);
    if (!item) {
      item = {
        index: d.furniture_index,
        kind: d.furniture_kind,
        room: d.room_id,
        bounds: new THREE.Box3(),
      };
      objects.set(item.index, item);
    }
    item.bounds.expandByObject(mesh);
  });
  const surfaces = [...objects.values()].filter((item) =>
    ["table", "desk", "counter"].includes(item.kind),
  );
  const seats = new Map();
  for (const chair of objects.values()) {
    if (chair.kind !== "chair") continue;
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
  const ray = new THREE.Raycaster();
  return (eye, rotation) => {
    const visible = [];
    for (const { index, kind, room, bounds } of objects.values()) {
      if (!anchorKinds.has(kind)) continue;
      const center = bounds.getCenter(new THREE.Vector3());
      const size = bounds.getSize(new THREE.Vector3());
      const direction = center.clone().sub(eye);
      const span = THREE.MathUtils.radToDeg(
        2 * Math.atan2(Math.max(size.x, size.z) / 2, direction.length()),
      );
      if (span < 7 || direction.length() > 14) continue;
      const clear = [center.y, bounds.max.y - size.y * 0.05].some((y) => {
        const delta = center.clone().setY(y).sub(eye);
        ray.far = delta.length();
        ray.set(eye, delta.normalize());
        const hit = ray.intersectObjects(occluders, false)[0];
        return !hit || hit.object.userData.furniture_index === index;
      });
      if (!clear) continue;
      const chairs = seats.get(index) || [];
      visible.push({
        index,
        kind,
        room,
        ...imagePoint(direction, rotation),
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

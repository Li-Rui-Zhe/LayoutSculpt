import { Box3, Raycaster, Vector3 } from "three";
import { standPoints } from "./tourGeometry.js";

// 部分模型将餐桌、岛台或户外座椅作为陈设层导出，没有可编辑家具编号。
// 保留已有安全机位。仅当第一站被陈设占用时，才把实物轮廓补入取景避让。
export function panoramaEyeFinder(model, minimumClearance) {
  const boxes = [];
  const ray = new Raycaster();
  ray.ray.direction.set(0, -1, 0);
  model.updateMatrixWorld(true);
  model.traverseVisible((mesh) => {
    const data = mesh.userData;
    if (
      !mesh.isMesh ||
      data.cutaway_only ||
      data.fixture_visual_placeholder ||
      data.structure_kind ||
      data.architecture_network ||
      data.wall_id
    )
      return;
    const { min, max } = new Box3().setFromObject(mesh);
    boxes.push({
      mesh,
      minX: min.x,
      maxX: max.x,
      minY: min.z,
      maxY: max.z,
      bottom: min.y,
      top: max.y,
    });
  });
  return (room) => {
    const station = room.stations[0];
    ray.ray.origin.set(station.x, station.height, station.y);
    ray.far = station.height - room.floor - 0.18;
    const obstacles = boxes.filter(
      (box) => box.top > room.floor + 0.18 && box.bottom < room.floor + 1.8,
    );
    const blocked = obstacles.some(
      (box) =>
        station.x >= box.minX &&
        station.x <= box.maxX &&
        station.y >= box.minY &&
        station.y <= box.maxY &&
        ray.intersectObject(box.mesh, false).length > 0,
    );
    const point = blocked
      ? (standPoints(room.polygon, obstacles, minimumClearance)[0] ?? station)
      : station;
    return new Vector3(point.x, station.height, point.y);
  };
}

const subjects = [
  "bed",
  "sofa",
  "table",
  "desk",
  "bathtub",
  "sink",
  "counter",
  "shower",
  "shower_walk_in",
  "shower_open",
  "toilet",
  "bookshelf",
  "armchair",
  "chair",
];

// 优先按用途选主角，避免把“床尾斗柜”认成床，或在书房默认看向门外。
export function panoramaFocus(landmarks) {
  for (const kind of subjects) {
    const target = landmarks.find((item) => item.kind === kind);
    if (target) return target;
  }
  return landmarks.find(
    ({ kind, label }) =>
      !kind && /床$|沙发|餐桌|浴缸|水槽|洗手盆|书桌|工作台/.test(label),
  );
}

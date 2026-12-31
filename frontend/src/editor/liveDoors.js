import * as THREE from "three";
import { openingParts } from "./openingVisuals.js";
import { planOrigin } from "./liveModel.js";
import { previewKey } from "./previewIdentity.js";

const poseKeys = ["angle", "hinge", "swing"];
const shape = (o) =>
  Object.fromEntries(Object.entries(o).filter(([k]) => !poseKeys.includes(k)));

// 仅已绑定的门扇支持本地变换。洞口、墙体或款式变化仍交给建模器。
export function doorPoseSnapshot(base, current, indices = []) {
  if (!base || !current) return base;
  const openings = base.layout.openings.map((o, i) => {
    const next = current.layout.openings[i];
    if (
      !indices.includes(i) ||
      !next ||
      previewKey(shape(o)) !== previewKey(shape(next))
    )
      return o;
    const wall = base.layout.walls.find((w) => w.id === o.wall_id);
    const nextWall = current.layout.walls.find((w) => w.id === next.wall_id);
    if (!wall || previewKey(wall) !== previewKey(nextWall)) return o;
    return {
      ...shape(o),
      ...Object.fromEntries(
        poseKeys.filter((key) => key in next).map((key) => [key, next[key]]),
      ),
    };
  });
  return { ...base, layout: { ...base.layout, openings } };
}

export function canSyncDoorPoses(base, current, indices) {
  return (
    previewKey(doorPoseSnapshot(base, current, indices)) === previewKey(current)
  );
}

function partsFor(opening, wall, origin) {
  const dx = wall.end.x - wall.start.x,
    dz = wall.end.y - wall.start.y;
  const length = Math.hypot(dx, dz),
    angle = -Math.atan2(dz, dx);
  if (length < 0.001) return [];
  const simple =
    (opening.door_style || "hinged") === "hinged" &&
    (opening.door_material || "wood") === "wood" &&
    (opening.window_style || "fixed") === "fixed" &&
    (opening.glass_type || "clear") === "clear";
  if (simple) {
    const end = opening.hinge === "end";
    const at = opening.offset + (end ? opening.width : 0);
    const rotation =
      angle +
      (end ? Math.PI : 0) +
      THREE.MathUtils.degToRad(opening.angle ?? 90) *
        (opening.swing === "right" ? -1 : 1);
    const width = Math.max(0.03, opening.width - 0.04);
    return [
      {
        role: "leaf",
        rotation,
        center: new THREE.Vector3(
          wall.start.x +
            (dx * at) / length -
            origin.x +
            (Math.cos(rotation) * width) / 2,
          opening.height / 2,
          wall.start.y +
            (dz * at) / length -
            origin.y -
            (Math.sin(rotation) * width) / 2,
        ),
      },
    ];
  }
  return openingParts(opening, wall.thickness).map((p) => {
    const at = opening.offset + p.position[0],
      depth = p.position[2];
    return {
      role: p.role,
      rotation: angle + p.angle,
      center: new THREE.Vector3(
        wall.start.x + (dx * at - dz * depth) / length - origin.x,
        p.position[1],
        wall.start.y + (dz * at + dx * depth) / length - origin.y,
      ),
    };
  });
}

export function bindLiveDoors(model, document) {
  const bindings = new Map(),
    origin = planOrigin(document);
  model.updateMatrixWorld(true);
  const inverse = model.matrixWorld.clone().invert();
  document.layout.openings.forEach((opening, index) => {
    if (
      opening.kind !== "door" ||
      opening.door_leaf === false ||
      opening.door_style === "sliding"
    )
      return;
    const wall = document.layout.walls.find((w) => w.id === opening.wall_id);
    if (!wall) return;
    const parts = partsFor(opening, wall, origin),
      nodes = [];
    const moving = new Set();
    parts.forEach((part, i) => {
      if (part.role !== "fixed") moving.add(i);
    });
    let unsupported = false;
    model.traverse((node) => {
      const data = node.userData;
      if (!node.isMesh || data.editor_proxy || data.opening_index !== index)
        return;
      if (data.opening_part === "fixed") return;
      // A split leaf can have several meshes. Bind all of them to the same part.
      const part = data.opening_part_index;
      if (
        !Number.isInteger(part) ||
        !parts[part] ||
        parts[part].role !== data.opening_part
      ) {
        unsupported = true;
        return;
      }
      const matrix = new THREE.Matrix4().multiplyMatrices(
        inverse,
        node.matrixWorld,
      );
      node.geometry.computeBoundingBox();
      const center = node.geometry.boundingBox
        .getCenter(new THREE.Vector3())
        .applyMatrix4(matrix);
      const expected = parts[part].center;
      if (Math.hypot(expected.x - center.x, expected.z - center.z) > 0.015) {
        unsupported = true;
        return;
      }
      moving.delete(part);
      nodes.push({ node, matrix, part });
    });
    if (!unsupported && nodes.length && !moving.size)
      bindings.set(index, { model, opening, wall, parts, nodes, origin });
  });
  return bindings;
}

export function syncLiveDoors(bindings, base, current) {
  const snapshot = doorPoseSnapshot(base, current, [...bindings.keys()]);
  for (const [index, binding] of bindings) {
    const { model, wall, parts, nodes, origin } = binding;
    const next = partsFor(snapshot.layout.openings[index], wall, origin);
    model.updateMatrixWorld(true);
    for (const { node, matrix, part } of nodes) {
      const from = parts[part],
        to = next[part];
      const transform = new THREE.Matrix4()
        .makeTranslation(to.center.x, 0, to.center.z)
        .multiply(
          new THREE.Matrix4().makeRotationY(to.rotation - from.rotation),
        )
        .multiply(
          new THREE.Matrix4().makeTranslation(
            -from.center.x,
            0,
            -from.center.z,
          ),
        )
        .multiply(matrix);
      const local = node.parent.matrixWorld
        .clone()
        .invert()
        .multiply(model.matrixWorld)
        .multiply(transform);
      local.decompose(node.position, node.quaternion, node.scale);
      node.updateMatrix();
    }
    model.updateMatrixWorld(true);
  }
}

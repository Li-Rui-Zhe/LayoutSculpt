import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import {
  bindLiveDoors,
  canSyncDoorPoses,
  doorPoseSnapshot,
  syncLiveDoors,
} from "../src/editor/liveDoors.js";

function fixture() {
  return {
    layout: {
      walls: [
        { id: "w", start: { x: 0, y: 0 }, end: { x: 4, y: 0 }, height: 2.7 },
      ],
      openings: [
        { kind: "door", wall_id: "w", offset: 1, width: 1, height: 2.1 },
      ],
      rooms: [],
      lights: [],
      outline: [],
    },
    furniture: { items: [] },
  };
}

test("门扇默认值、反向开启和撤销可本地处理，不改写模型快照", () => {
  const base = fixture(),
    before = structuredClone(base),
    next = structuredClone(base);
  Object.assign(next.layout.openings[0], {
    angle: 37,
    hinge: "end",
    swing: "right",
  });
  assert.equal(canSyncDoorPoses(base, next, [0]), true);
  assert.equal(canSyncDoorPoses(base, next, []), false);
  assert.equal(canSyncDoorPoses(base, before, [0]), true);
  assert.deepEqual(doorPoseSnapshot(base, next, [0]), next);
  assert.deepEqual(base, before);
});

test("修改洞口、移动墙体、更换款式、增删门及其他设计仍需建模", () => {
  for (const change of [
    (d) => d.layout.openings[0].width++,
    (d) => d.layout.openings[0].offset++,
    (d) => (d.layout.openings[0].door_style = "double"),
    (d) => (d.layout.openings[0].door_leaf = false),
    (d) => d.layout.walls[0].end.x++,
    (d) => d.layout.openings.push({ ...d.layout.openings[0] }),
    (d) => d.layout.openings.pop(),
    (d) => d.layout.lights.push({ id: "new" }),
  ]) {
    const base = fixture(),
      next = structuredClone(base);
    next.layout.openings[0].angle = 45;
    change(next);
    assert.equal(canSyncDoorPoses(base, next, [0]), false);
  }
});

test("门扇按构件编号旋转，跨剖切面时上下两段同步，重命名不影响门框", () => {
  const base = fixture();
  base.layout.outline = [
    { x: 0, y: 0 },
    { x: 4, y: 4 },
  ];
  base.layout.openings[0].angle = 0;
  const model = new THREE.Group();
  const frame = new THREE.Mesh(new THREE.BoxGeometry());
  frame.name = "门扇_误导名称";
  frame.userData = { opening_index: 0, opening_part: "fixed" };
  model.add(frame);
  const leaves = [0.6, 1.65].map((height) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.9, 0.035));
    mesh.name = "Custom 𠮷🪑";
    mesh.userData = {
      opening_index: 0,
      opening_part: "leaf",
      opening_part_index: 0,
    };
    mesh.position.set(-0.52, height, -2);
    model.add(mesh);
    return mesh;
  });
  const bindings = bindLiveDoors(model, base);
  assert.equal(bindings.size, 1);
  const next = structuredClone(base);
  next.layout.openings[0].angle = 90;
  syncLiveDoors(bindings, base, next);
  for (const leaf of leaves) {
    assert.ok(Math.abs(leaf.position.x + 1) < 1e-6);
    assert.ok(Math.abs(leaf.position.z + 2.48) < 1e-6);
  }
  assert.deepEqual(frame.position.toArray(), [0, 0, 0]);
  leaves[0].userData.opening_part_index = 99;
  assert.equal(bindLiveDoors(model, next).size, 0);
});

import test from "node:test";
import assert from "node:assert/strict";
import { Box3, BoxGeometry, CylinderGeometry, Group, Mesh } from "three";
import { panoramaFurniture } from "../src/viewer/panoramaFurniture.js";

function part(root, kind, name, geometry, data = {}) {
  const mesh = new Mesh(geometry);
  mesh.name = name;
  mesh.userData = {
    furniture_index: 1,
    furniture_kind: kind,
    room_id: "room",
    ...data,
  };
  root.add(mesh);
  return mesh;
}

test("带旋转和缩放的基础家具保留占地、床头及每把椅子的方向，切换可还原", () => {
  const root = new Group();
  root.rotation.y = 0.63;
  root.scale.set(1.15, 0.9, 1.07);
  const parts = [
    ["bed", "床头"],
    ["bed", "床垫"],
    ["sofa", "沙发背"],
    ["table", "桌面"],
    ["chair", "椅背"],
    ["chair", "椅背"],
  ].map(([kind, name], i) => {
    const mesh = part(
      root,
      kind,
      name + "_" + i,
      new BoxGeometry(1, 0.4, 0.2),
      { furniture_index: i },
    );
    mesh.rotation.y = i;
    mesh.position.set(i * 0.31, 1, -0.16);
    return mesh;
  });
  const originals = parts.map((m) => m.geometry);
  const bounds = parts.map((m) => new Box3().setFromObject(m));
  const templates = panoramaFurniture(root);
  templates.set(true);
  for (const [i, mesh] of parts.entries()) {
    assert.notEqual(mesh.geometry, originals[i]);
    const box = new Box3().setFromObject(mesh);
    assert.ok(
      box.min.distanceTo(bounds[i].min) < 1e-5 &&
        box.max.distanceTo(bounds[i].max) < 1e-5,
    );
    assert.equal(mesh.userData.furniture_index, i);
  }
  templates.dispose();
  assert.deepEqual(
    parts.map((m) => m.geometry),
    originals,
  );
});

test("左右贵妃位和圆桌保留轮廓，精细原型去掉装饰，指定素材与 DIY 原样白化", () => {
  const root = new Group();
  const box = new BoxGeometry(1, 1, 1);
  const left = part(root, "sofa", "left", box, { panorama_part: "贵妃承托" });
  const right = part(root, "sofa", "right", box, { panorama_part: "贵妃承托" });
  left.position.x = -1;
  right.position.x = 1;
  const round = part(
    root,
    "table",
    "round",
    new CylinderGeometry(0.6, 0.6, 0.1, 32),
    { panorama_part: "圆角实木桌面" },
  );
  const trim = part(root, "sofa", "detail", box, { panorama_part: "坐垫缝线" });
  const imported = part(root, "bed", "床垫_1", box, {
    asset_id: "snapshot:test",
  });
  const diy = part(root, "bed", "床垫_2", box, { diy_part_id: "p" });
  const template = panoramaFurniture(root);
  template.set(true);
  assert.equal(trim.visible, false);
  assert.ok([left, right, round, imported, diy].every((m) => m.visible));
  assert.equal(round.geometry.type, "CylinderGeometry");
  assert.deepEqual([left.position.x, right.position.x], [-1, 1]);
  assert.ok([imported, diy].every((m) => m.geometry === box));
  template.dispose();
  assert.equal(trim.visible, true);
});

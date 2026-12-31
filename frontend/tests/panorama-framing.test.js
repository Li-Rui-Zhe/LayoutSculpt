import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import {
  panoramaEyeFinder,
  panoramaFocus,
} from "../src/viewer/panoramaFraming.js";

const room = {
  polygon: [
    { x: -2, y: -1.5 },
    { x: 2, y: -1.5 },
    { x: 2, y: 1.5 },
    { x: -2, y: 1.5 },
  ],
  stations: [{ x: 0, y: 0, height: 1.58 }],
  floor: 0.03,
};

test("全景取景绕开没有家具编号的岛台，保留地毯上的安全站位", () => {
  const model = new THREE.Group();
  const island = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.1, 0.9));
  island.position.y = 0.88;
  const rug = new THREE.Mesh(new THREE.BoxGeometry(4, 0.03, 3));
  rug.position.y = 0.06;
  model.add(island, rug);
  const eye = panoramaEyeFinder(model, 0.12)(room);
  assert.ok(Math.abs(eye.x) > 0.91 || Math.abs(eye.z) > 0.56);
  assert.equal(eye.y, 1.58);
  island.visible = false;
  assert.deepEqual(
    panoramaEyeFinder(model, 0.12)(room).toArray(),
    [0, 1.58, 0],
  );
});

test("站位在圆桌包围盒的空角仍保留原视角", () => {
  const model = new THREE.Group();
  const table = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.1, 32));
  table.position.set(0.88, 0.8, 0.88);
  model.add(table);
  assert.deepEqual(
    panoramaEyeFinder(model, 0.12)(room).toArray(),
    [0, 1.58, 0],
  );
});

test("书房优先看书桌，卧室排除名称带床的柜子，忽略只有名称的沙发", () => {
  const desk = { kind: "desk", label: "临窗工作台" };
  const chair = { kind: "chair", label: "工作椅" };
  const cabinet = { kind: "cabinet", label: "床尾胡桃木斗柜" };
  const sofa = { label: "三人沙发" };
  assert.equal(panoramaFocus([chair, desk]), desk);
  assert.equal(panoramaFocus([cabinet]), undefined);
  assert.equal(panoramaFocus([cabinet, sofa]), undefined);
});

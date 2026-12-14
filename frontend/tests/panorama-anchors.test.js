import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { panoramaAnchorFinder } from "../src/viewer/panoramaAnchors.js";

test("两间都看到同一张桌，隔墙不借图；书椅不计入餐桌", () => {
  const model = new THREE.Group();
  function mesh(size, x, y, z, data) {
    const item = new THREE.Mesh(new THREE.BoxGeometry(...size));
    item.userData = data;
    item.position.set(x, y, z);
    model.add(item);
    return item;
  }
  function furniture(i, kind, size, x, z) {
    return mesh(size, x, 0.55, z, {
      furniture_index: i,
      furniture_kind: kind,
      room_id: "dining",
    });
  }
  furniture(1, "table", [1.6, 0.8, 1], 0, 0);
  furniture(2, "chair", [0.35, 0.65, 0.35], 0.4, 0.8);
  furniture(3, "chair", [0.35, 0.65, 0.35], -0.4, -0.8);
  furniture(4, "desk", [1.2, 1, 0.7], 3, 0);
  furniture(5, "chair", [0.35, 0.65, 0.35], 3, 0.7);
  const eye = new THREE.Vector3(0, 1.55, 4);
  let anchors = panoramaAnchorFinder(model)(eye, 0);
  assert.equal(anchors.length, 1);
  assert.equal(anchors[0].index, 1);
  assert.equal(anchors[0].seats.length, 2);
  assert.equal(
    panoramaAnchorFinder(model)(new THREE.Vector3(-4, 1.55, 0), 0)[0].index,
    1,
  );
  mesh([8, 3, 0.2], 0, 1.5, 2, { wall_id: "divider" });
  anchors = panoramaAnchorFinder(model)(eye, 0);
  assert.deepEqual(anchors, []);
});

test("家具只有侧面可见时，参考点落在露出的部分，窗后家具不抢占区域图", () => {
  const model = new THREE.Group();
  const sofa = new THREE.Mesh(new THREE.BoxGeometry(3, 1, 0.7));
  sofa.position.y = 0.5;
  sofa.userData = {
    room_id: "living",
    furniture_index: 0,
    furniture_kind: "sofa",
  };
  const column = new THREE.Mesh(new THREE.BoxGeometry(0.45, 3, 0.1));
  column.position.set(0, 1.5, 2);
  model.add(sofa, column);
  const eye = new THREE.Vector3(0, 1.55, 4);
  const [anchor] = panoramaAnchorFinder(model)(eye, 0);
  assert.ok(Math.abs(anchor.x - 25) > 2, "参考点应避开画面横向 25% 的柱子");
  const glass = new THREE.Mesh(new THREE.BoxGeometry(5, 3, 0.04));
  glass.userData.opening_glass = true;
  glass.position.set(0, 1.5, 1);
  model.add(glass);
  assert.deepEqual(panoramaAnchorFinder(model)(eye, 0), []);
});

test("穿过遮挡物缝隙只照到空处时，不借用包围盒内实际看不到的家具", () => {
  const model = new THREE.Group();
  for (const x of [-1, 1]) {
    const part = new THREE.Mesh(new THREE.BoxGeometry(0.3, 1, 0.2));
    part.position.set(x, 0.5, 0);
    part.userData = {
      room_id: "dining",
      furniture_index: 1,
      furniture_kind: "table",
    };
    const screen = new THREE.Mesh(new THREE.BoxGeometry(0.5, 3, 0.1));
    screen.position.set(x / 2, 1.5, 2);
    model.add(part, screen);
  }
  const eye = new THREE.Vector3(0, 1.55, 4);
  assert.deepEqual(panoramaAnchorFinder(model)(eye, 0), []);
});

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

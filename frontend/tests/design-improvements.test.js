import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import {
  followAttachments,
  attachmentError,
  parentOptions,
} from "../src/editor/attachments.js";
import { placementInspector } from "../src/editor/placementFeedback.js";
import { versionChanges } from "../src/components/versionDiff.js";
import { bindLiveLayers, syncLiveLayers } from "../src/editor/liveLayers.js";
import { canSyncLiveScene } from "../src/editor/liveSceneUpdates.js";
import { identifyObjects, lockedChange } from "../src/editor/objectIdentity.js";
import { batchFurniture } from "../src/editor/batch.js";

function fixture() {
  return {
    layout: {
      outline: [
        { x: 0, y: 0 },
        { x: 8, y: 0 },
        { x: 8, y: 6 },
        { x: 0, y: 6 },
      ],
      rooms: [
        {
          id: "r",
          polygon: [
            { x: 0, y: 0 },
            { x: 8, y: 0 },
            { x: 8, y: 6 },
            { x: 0, y: 6 },
          ],
        },
      ],
      walls: [],
      openings: [],
      lights: [],
      presentation_layers: [],
    },
    furniture: {
      items: [
        {
          edit_id: "table",
          name: "桌子",
          room_id: "r",
          kind: "table",
          x: 2,
          y: 2,
          width: 2,
          depth: 1,
          height: 0.8,
          elevation: 0,
          rotation: 0,
        },
        {
          edit_id: "plant",
          name: "花瓶",
          room_id: "r",
          kind: "plant",
          x: 2.5,
          y: 2,
          width: 0.2,
          depth: 0.2,
          height: 0.3,
          elevation: 0.8,
          rotation: 0,
          parent_furniture_id: "table",
        },
      ],
    },
  };
}
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);
test("父家具平移旋转与高度联动，孩子尺寸不变且不会二次累计", () => {
  const before = fixture(),
    next = structuredClone(before);
  Object.assign(next.furniture.items[0], {
    x: 4,
    y: 3,
    rotation: 90,
    height: 1,
  });
  const actual = followAttachments(before, next),
    child = actual.furniture.items[1];
  close(child.x, 4);
  close(child.y, 3.5);
  close(child.elevation, 1);
  close(child.rotation, 90);
  assert.equal(child.width, 0.2);
  assert.equal(before.furniture.items[1].x, 2.5);
  assert.deepEqual(followAttachments(before, actual), actual);
});
test("同时复制桌子和摆件时只跟随副本，单独复制摆件时保留原绑定", () => {
  const original = fixture();
  const copied = identifyObjects(batchFurniture(original, [1, 0], "copy"));
  const moved = structuredClone(copied);
  moved.furniture.items[3].x += 1;
  const [table, plant, newPlant, newTable] = followAttachments(copied, moved).furniture.items;
  assert.equal(plant.parent_furniture_id, table.edit_id);
  assert.equal(newPlant.parent_furniture_id, newTable.edit_id);
  close(plant.x, 2.5);
  close(newPlant.x, 3.7);
  const single = batchFurniture(original, [1], "copy");
  assert.equal(single.furniture.items[2].parent_furniture_id, table.edit_id);
});

test("新绑定与明确移动孩子保持原位，删除父家具解除关系", () => {
  const before = fixture(),
    next = structuredClone(before);
  next.furniture.items[1].x = 5;
  next.furniture.items[0].x = 4;
  assert.equal(followAttachments(before, next).furniture.items[1].x, 5);
  delete before.furniture.items[1].parent_furniture_id;
  assert.equal(followAttachments(before, next).furniture.items[1].x, 5);
  const removed = fixture();
  removed.furniture.items.shift();
  assert.equal(
    followAttachments(fixture(), removed).furniture.items[0]
      .parent_furniture_id,
    null,
  );
});
test("循环禁止、候选过滤与锁定孩子保护", () => {
  const doc = fixture();
  assert.equal(parentOptions(doc, doc.furniture.items[0]).length, 0);
  doc.furniture.items[0].parent_furniture_id = "plant";
  assert.match(attachmentError(doc), /循环/);
  assert.throws(() => followAttachments(fixture(), doc), /循环/);
  const before = fixture();
  before.furniture.items[1].edit_locked = true;
  const next = structuredClone(before);
  next.furniture.items[0].x++;
  assert.match(lockedChange(before, followAttachments(before, next)), /锁定/);
});
test("编辑无关属性不会改写锁定摆件的角度或它所在的分区", () => {
  const before = fixture();
  Object.assign(before.furniture.items[1], {
    edit_locked: true,
    rotation: -15,
    room_id: "other",
  });
  const changed = structuredClone(before);
  changed.furniture.items[0].name = "书桌";
  const result = followAttachments(before, changed);
  assert.equal(lockedChange(before, result), "");
  assert.deepEqual(result, changed);
});

test("跨区绑定的摆件移动后按自身位置分配房间，平移保留原角度", () => {
  const before = fixture();
  const [room] = before.layout.rooms;
  const other = { ...structuredClone(room), id: "other" };
  room.polygon[1].x = room.polygon[2].x = 3.5;
  other.polygon[0].x = other.polygon[3].x = 3.5;
  before.layout.rooms.push(other);
  before.furniture.items[1].rotation = -30;
  const changed = structuredClone(before);
  changed.furniture.items[0].x = 3.25;
  const child = followAttachments(before, changed).furniture.items[1];
  assert.equal(child.x, 3.75);
  assert.equal(child.room_id, "other");
  assert.equal(child.rotation, -30);
});

test("多级依附与区域陈设随同一父家具移动", () => {
  const before = fixture();
  before.furniture.items.push({
    ...before.furniture.items[1],
    edit_id: "leaf",
    parent_furniture_id: "plant",
    x: 2.55,
    elevation: 1.1,
  });
  before.layout.presentation_layers = [
    {
      id: "decor",
      parent_furniture_id: "table",
      x: 3,
      y: 2,
      elevation: 0.8,
      rotation: 0,
    },
  ];
  const next = structuredClone(before);
  next.furniture.items[0].x++;
  const result = followAttachments(before, next);
  close(result.furniture.items[2].x, 3.55);
  close(result.layout.presentation_layers[0].x, 4);
});
test("摆放检查考虑高度、隐藏对象、房间边界和门口", () => {
  const doc = fixture(),
    inspect = placementInspector(doc);
  assert.equal(inspect(doc, { type: "furniture", index: 1 }).warning, false);
  doc.furniture.items[1].elevation = 0;
  assert.match(inspect(doc, { type: "furniture", index: 1 }).text, /重叠/);
  doc.furniture.items[0].edit_hidden = true;
  assert.equal(inspect(doc, { type: "furniture", index: 1 }).warning, false);
  doc.furniture.items[1].x = 9;
  assert.match(inspect(doc, { type: "furniture", index: 1 }).text, /边界/);
  doc.layout.walls = [
    {
      id: "w",
      start: { x: 0, y: 0 },
      end: { x: 8, y: 0 },
      height: 2.7,
      thickness: 0.2,
    },
  ];
  doc.layout.openings = [
    { kind: "door", wall_id: "w", offset: 1, width: 1, height: 2.1 },
  ];
  Object.assign(doc.furniture.items[1], { x: 1.5, y: 0.3 });
  assert.match(
    placementInspector(doc)(doc, { type: "furniture", index: 1 }).text,
    /门口/,
  );
});
test("版本差异匹配旧对象，忽略无关编辑元数据，仍显示具体属性", () => {
  const a = {
    rooms: [{ id: "r", name: "客厅" }],
    furniture: [{ name: "桌子", x: 2, y: 2 }],
  };
  const b = structuredClone(a);
  b.rooms[0].edit_id = "rooms-r";
  b.furniture[0].edit_id = "furniture-0";
  b.furniture[0].edit_locked = true;
  assert.deepEqual(versionChanges(a, b), []);
  b.furniture[0].x = 3;
  assert.deepEqual(
    versionChanges(a, b).map((v) => v.fields),
    [["位置"]],
  );
  b.furniture = [];
  assert.equal(versionChanges(a, b)[0].action, "移除");
});
test("版本对比沿用草稿补号规则，移动一件家具只报告一次位置变化", () => {
  const before = { furniture: [{ name: "桌", edit_id: "furniture-1", x: 2 }, { name: "椅" }] };
  const draft = identifyObjects({
    layout: {},
    furniture: { items: structuredClone(before.furniture) },
  }, true);
  const after = { furniture: draft.furniture.items };
  assert.deepEqual(versionChanges(before, after), []);
  after.furniture[0].x += 1;
  const changes = versionChanges(before, after);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].name, "桌");
  assert.deepEqual(changes[0].fields, ["位置"]);
  assert.equal(before.furniture[1].edit_id, undefined);
});

test("版本对比记录用途变化，显式指定原用途时忽略等价变更", () => {
  const base = { rooms: [{ id: "a", name: "南区", kind: "bedroom" }] };
  const saved = (use) => ({ ...base, room_uses: { a: use } });
  assert.deepEqual(versionChanges(base, saved("bedroom")), []);
  const [change] = versionChanges(base, saved("study"));
  assert.deepEqual(change.fields, ["空间用途"]);
  assert.equal(change.name, "南区");
});

test("真实陈设网格绑定保持原位，修改位姿即时同步，缺网格不能假报同步", () => {
  const before = fixture();
  before.layout.presentation_layers = [
    { id: "decor", x: 2, y: 2, elevation: 0, rotation: 0, visible: true },
  ];
  const model = new THREE.Group(),
    mesh = new THREE.Mesh(
      new THREE.BoxGeometry(),
      new THREE.MeshBasicMaterial(),
    );
  mesh.userData.presentation_layer_id = "decor";
  mesh.position.set(1, 1, 1);
  model.add(mesh);
  model.updateMatrixWorld(true);
  const old = mesh.getWorldPosition(new THREE.Vector3());
  const groups = bindLiveLayers(model, before);
  model.updateMatrixWorld(true);
  assert.ok(mesh.getWorldPosition(new THREE.Vector3()).distanceTo(old) < 1e-8);
  const next = structuredClone(before);
  next.layout.presentation_layers[0].x += 2;
  syncLiveLayers(groups, next);
  model.updateMatrixWorld(true);
  close(mesh.getWorldPosition(new THREE.Vector3()).x, old.x + 2);
  assert.equal(canSyncLiveScene(before, next, { layerIds: ["decor"] }), true);
  assert.equal(canSyncLiveScene(before, next, {}), false);
  next.layout.presentation_layers[0].visible = false;
  syncLiveLayers(groups, next);
  assert.equal(groups.get("decor").visible, false);
});

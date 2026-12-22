import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import catalog from "../../assets/furniture/catalog.json" with { type: "json" };
import {
  panoramaAnchorFinder,
  panoramaObjects,
} from "../src/viewer/panoramaAnchors.js";
import { furnitureUse } from "../../shared/white-model/templates.js";
import {
  panoramaFurnitureInfo,
  panoramaLandmarks,
} from "../src/viewer/panoramaSemantics.js";

function snapshot(id) {
  const entry = catalog.items.find((item) => item.kind === id);
  const asset_id = "snapshot:" + entry.sha256;
  return {
    kind: entry.furniture_kind || id,
    name: entry.name,
    room_id: "room",
    asset_id,
    panorama_asset: { snapshot: asset_id, catalog_kind: id },
  };
}

test("同一白模只复用外形，生图提示保留目录用途并去掉颜色材质", () => {
  for (const [id, expected] of Object.entries({
    pantry: "厨房食品高柜",
    bath_tall: "浴室收纳高柜",
    cleaning_cabinet: "家政清洁柜",
    sofa_sleeper: "沙发床",
    sofa: "直排沙发",
    utility_sink: "洗衣盆柜",
    kids_table: "儿童活动桌",
    kids_chair: "儿童椅",
    balcony_table: "户外茶桌",
    balcony_chair: "户外休闲椅",
    bench_shoes: "换鞋凳",
    dining_bench: "长餐凳",
    bed_kids: "儿童床",
  })) {
    const item = snapshot(id);
    const info = panoramaFurnitureInfo({ room_id: "room" }, item, "客厅");
    assert.equal(info.guideLabel, expected, id);
    assert.equal(info.label, item.name);
  }
});

test("通用白模从物件名和房间判定用途，模糊高柜不指定衣柜", () => {
  const cabinet = { kind: "cabinet", white_template: "wardrobe" };
  assert.equal(furnitureUse(cabinet, "西厨厨房"), "pantry");
  assert.equal(furnitureUse(cabinet, "主卫生间"), "bath_tall");
  assert.equal(furnitureUse(cabinet, "生活阳台"), "cleaning_cabinet");
  assert.equal(furnitureUse(cabinet, "书房"), undefined);
  assert.equal(
    furnitureUse({ ...cabinet, white_template: "lowCabinet" }, "阳台"),
    undefined,
  );
  assert.equal(furnitureUse({ kind: "sink" }, "洗衣房"), "utility_sink");
  assert.equal(furnitureUse({ kind: "sink" }, "厨房"), "counter_sink");
  assert.equal(furnitureUse({ kind: "sink" }, "卫生间"), "sink");
  assert.equal(
    furnitureUse({ kind: "sofa", name: "灰色抽拉沙发床" }, "客厅"),
    "sofa_sleeper",
  );
  assert.equal(panoramaFurnitureInfo({}, cabinet, "书房").guideLabel, "收纳柜");
});

test("原模型、DIY 和不匹配的素材快照不会套用白模名称", () => {
  const piano = { ...snapshot("sofa_sleeper"), name: "钢琴", kind: "model" };
  for (const item of [
    piano,
    { ...piano, kind: "custom", diy: {} },
    { ...snapshot("sofa_sleeper"), asset_id: "snapshot:other", name: "钢琴" },
  ]) {
    const info = panoramaFurnitureInfo({ room_id: "room" }, item, "客厅");
    assert.equal(info.label, "钢琴");
    assert.equal(info.guideLabel, undefined);
    assert.equal(furnitureUse(item, "客厅"), undefined);
  }
});

test("旧模型使用同一套索引标记可见参考点与提示，邻室可见物件只标一次", () => {
  const model = new THREE.Group();
  const add = (data) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1, 0.6));
    mesh.userData = { room_id: "room", ...data };
    mesh.position.y = 0.5;
    model.add(mesh);
    return mesh;
  };
  add({ furniture_index: 0 });
  const legacy = add({ furniture_name: "钢琴" });
  legacy.position.x = 2;
  const objects = panoramaObjects(model, {
    furniture: [snapshot("sofa_sleeper")],
  });
  assert.equal(objects.get(legacy).label, "钢琴");
  const anchors = panoramaAnchorFinder(
    model,
    undefined,
    objects,
  )(new THREE.Vector3(0, 1.5, 4), 0);
  assert.equal(anchors.length, 1);
  assert.equal(anchors[0].kind, "sofa");
  assert.deepEqual(
    panoramaLandmarks([{ index: 0, yaw: 0 }], anchors, objects, 0, "room"),
    [{ label: "沙发床", x: anchors[0].x }],
  );
  assert.deepEqual(panoramaLandmarks([], anchors, objects, 0, "hall"), [
    { label: "邻室·沙发床", x: anchors[0].x },
  ]);
});

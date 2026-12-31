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
    pantry: "Kitchen pantry cabinet",
    bath_tall: "Tall bathroom cabinet",
    cleaning_cabinet: "Cleaning cupboard",
    sofa_sleeper: "Sofa bed",
    sofa: "Straight sofa",
    utility_sink: "Laundry sink cabinet",
    kids_table: "Children's activity table",
    kids_chair: "Children's chair",
    balcony_table: "Outdoor coffee table",
    balcony_chair: "Outdoor lounge chair",
    bench_shoes: "Shoe bench",
    dining_bench: "Long dining bench",
    bed_kids: "Children's bed",
  })) {
    const item = snapshot(id);
    const info = panoramaFurnitureInfo({ room_id: "room" }, item, "living");
    assert.equal(info.guideLabel, expected, id);
    assert.equal(info.label, item.name);
  }
});

test("柜子和沙发按用途与房间类型判断，随意改名不改变用途", () => {
  const cabinet = { kind: "cabinet", white_template: "wardrobe", name: "书柜" };
  assert.equal(furnitureUse(cabinet, "kitchen"), "pantry");
  assert.equal(furnitureUse(cabinet, "bathroom"), "bath_tall");
  assert.equal(furnitureUse(cabinet, "balcony"), "cleaning_cabinet");
  assert.equal(furnitureUse(cabinet, "study"), undefined);
  assert.equal(
    furnitureUse({ ...cabinet, use_id: "pantry" }, "bathroom"),
    "pantry",
  );
  assert.equal(furnitureUse({ kind: "sink" }, "balcony"), "utility_sink");
  assert.equal(
    furnitureUse({ kind: "sofa", name: "灰色抽拉沙发床" }, "living"),
    undefined,
  );
  assert.equal(
    furnitureUse(
      { kind: "sofa", name: "Chair", use_id: "sofa_sleeper" },
      "living",
    ),
    "sofa_sleeper",
  );
  assert.equal(
    panoramaFurnitureInfo({}, cabinet, "study").guideLabel,
    "Tall storage cabinet",
  );
});

test("全库快照、独立 GLB 和不同语言的名称对应同一模板及漫游提示", () => {
  for (const entry of catalog.items) {
    const item = snapshot(entry.kind);
    const data = {
      room_id: "room",
      asset_id: item.asset_id,
      builtin_kind: entry.kind,
      furniture_kind: item.kind,
    };
    const info = panoramaFurnitureInfo(data, null, "living");
    assert.ok(info.template, entry.kind);
    assert.match(info.guideLabel, /^[a-z]/i, entry.kind);
    for (const name of [entry.name, "My chair", "我的储物床"]) {
      const renamed = panoramaFurnitureInfo(data, { ...item, name }, "living");
      assert.equal(renamed.template, info.template, entry.kind);
      assert.equal(renamed.guideLabel, info.guideLabel, entry.kind);
      assert.equal(renamed.label, name);
    }
  }
});

test("原模型、DIY 和不匹配的素材快照不会套用白模名称", () => {
  const piano = { ...snapshot("sofa_sleeper"), name: "钢琴", kind: "model" };
  for (const item of [
    piano,
    { ...piano, kind: "custom", diy: {} },
    { ...snapshot("sofa_sleeper"), asset_id: "snapshot:other", name: "钢琴" },
  ]) {
    const info = panoramaFurnitureInfo({ room_id: "room" }, item, "living");
    assert.equal(info.label, "钢琴");
    assert.equal(info.guideLabel, undefined);
    assert.equal(furnitureUse(item, "living"), undefined);
  }
});

test("仅用家具编号标记可见参考点与提示，邻室可见物件只标一次", () => {
  const model = new THREE.Group();
  const add = (data) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1, 0.6));
    mesh.userData = { room_id: "room", ...data };
    mesh.position.y = 0.5;
    model.add(mesh);
    return mesh;
  };
  add({ furniture_index: 0 });
  const unmarked = add({ furniture_name: "钢琴" });
  unmarked.position.x = 2;
  const objects = panoramaObjects(model, {
    furniture: [snapshot("sofa_sleeper")],
  });
  assert.deepEqual([...objects.keys()], [0]);
  const anchors = panoramaAnchorFinder(
    model,
    undefined,
    objects,
  )(new THREE.Vector3(0, 1.5, 4), 0);
  assert.equal(anchors.length, 1);
  assert.equal(anchors[0].kind, "sofa");
  assert.deepEqual(
    panoramaLandmarks([{ index: 0, yaw: 0 }], anchors, objects, 0, "room"),
    [{ label: "Sofa bed", x: anchors[0].x }],
  );
  assert.deepEqual(panoramaLandmarks([], anchors, objects, 0, "hall"), [
    { label: "Adjacent room: Sofa bed", x: anchors[0].x },
  ]);
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import {
  BoxGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  Raycaster,
  Vector3,
} from "three";
import {
  whiteFurnitureCatalog,
  whiteFurnitureGeometry,
  whiteFurnitureKey,
} from "../../shared/white-model/geometry.js";
import { whiteFurnitureInstances } from "../src/viewer/whiteFurnitureInstances.js";
import { restorableDraft } from "../src/editor/geometry.js";

import designCatalog from "../../assets/furniture/catalog.json" with { type: "json" };
import categories from "../../assets/panorama-categories.json" with { type: "json" };

const snap = "snapshot:" + "a".repeat(64);
test("白模规划可直接使用完整目录，改名保留造型，换类和手选素材优先", () => {
  for (const [white_template, { kind }] of Object.entries(
    whiteFurnitureCatalog,
  )) {
    const item = { white_template, kind, name: "我的家具" };
    assert.equal(whiteFurnitureKey(item), white_template);
    assert.equal(whiteFurnitureKey({ ...item, asset_id: snap }), null);
    assert.equal(whiteFurnitureKey({ ...item, size_reference: {} }), null);
  }
  assert.equal(
    whiteFurnitureKey({ kind: "bed", white_template: "sofa" }),
    "bedDouble",
  );
  assert.equal(
    whiteFurnitureKey({ kind: "model", white_template: "__proto__" }),
    null,
  );
  const device = {
    kind: "model",
    white_template: "wallAC",
    width: 0.86,
    depth: 0.22,
    height: 0.3,
    x: 1,
    y: 1,
    rotation: 0,
  };
  const doc = {
    layout: {
      rooms: [],
      walls: [],
      openings: [],
      outline: [
        { x: 0, y: 0 },
        { x: 2, y: 0 },
        { x: 0, y: 2 },
      ],
    },
    furniture: { items: [device] },
  };
  assert.equal(restorableDraft(doc), true);
  device.white_template = "sofa";
  assert.equal(restorableDraft(doc), false);
});

test("用途与模板决定造型，标签不影响无模板的基础家具", () => {
  for (const [kind, name, white_template] of [
    ["sofa", "左贵妃沙发", "chaiseLeft"],
    ["sofa", "客厅右侧沙发", "sofa"],
    ["counter", "面向餐区的备餐半岛", "island"],
    ["counter", "厨房东窗下水槽地柜", "sinkCounter"],
    ["desk", "书房转角书桌", "cornerDesk"],
    ["table", "圆餐桌", "roundTable"],
    ["table", "双柱椭圆餐桌", "ovalTable"],
    ["bookshelf", "五层厨房置物架", "openRack"],
    ["washing_machine", "洗烘一体机", "washer"],
  ]) {
    assert.equal(
      whiteFurnitureKey({ kind, name, white_template }),
      white_template,
    );
    assert.equal(
      whiteFurnitureKey({ kind, name }),
      whiteFurnitureKey({ kind, name: "Custom" }),
    );
  }
  const basin = {
    kind: "sink",
    name: "小洗手盆",
    elevation: 0.69,
    height: 0.16,
  };
  assert.equal(
    whiteFurnitureKey({ ...basin, placement_surface: "wall" }),
    "wallBasin",
  );
  assert.equal(whiteFurnitureKey(basin), "basin");
});

test("素材库逐款提供白模预览图，包括没有对应零售款的模板", () => {
  const dir = new URL("../../assets/white-model/thumbnails/", import.meta.url);
  const names = Object.keys(whiteFurnitureCatalog)
    .map((key) => key + ".webp")
    .sort();
  assert.deepEqual(
    readdirSync(dir)
      .filter((name) => name.endsWith(".webp"))
      .sort(),
    names,
  );
  for (const name of names) {
    assert.equal(
      readFileSync(new URL(name, dir)).toString("ascii", 8, 12),
      "WEBP",
      name,
    );
  }
});

test("所有白模能独立建模，按输入尺寸落地", () => {
  for (const [key, { size }] of Object.entries(whiteFurnitureCatalog)) {
    const [w, d, h] = size;
    const geo = whiteFurnitureGeometry(key, w, d, h);
    assert.ok(geo.getAttribute("position").count > 0);
    assert.ok(geo.getAttribute("normal").array.every(Number.isFinite), key);
    geo.computeBoundingBox();
    const { min, max } = geo.boundingBox;
    for (const [actual, expected] of [
      [min.x, -w / 2],
      [max.x, w / 2],
      [min.z, -d / 2],
      [max.z, d / 2],
      [min.y, 0],
      [
        max.y,
        key === "sinkCounter" ? h + Math.min(0.28, h * 0.35) + 0.0165 * h : h,
      ],
    ]) {
      assert.ok(
        Math.abs(actual - expected) < 1e-5,
        key + " " + actual + " vs " + expected,
      );
    }
    geo.dispose();
  }
});
test("白模映射唯一且用途一致，新增的未映射款式保留实物几何", () => {
  const ids = Object.values(whiteFurnitureCatalog).flatMap(
    (entry) => entry.catalog,
  );
  assert.equal(ids.length, new Set(ids).size);
  assert.ok(ids.length >= 115, "保留当前已覆盖的内置款式");
  const catalogIds = new Set(designCatalog.items.map((item) => item.kind));
  for (const id of ids) assert.ok(catalogIds.has(id), id);
  for (const entry of designCatalog.items) {
    const kind = entry.furniture_kind ?? entry.kind;
    const key = whiteFurnitureKey({
      kind,
      asset_id: snap,
      panorama_asset: { snapshot: snap, catalog_kind: entry.kind },
    });
    if (ids.includes(entry.kind))
      assert.equal(whiteFurnitureCatalog[key]?.kind, kind, entry.kind);
    else assert.equal(key, null, entry.kind);
  }
  for (const { kind, guide } of Object.values(whiteFurnitureCatalog)) {
    assert.match(categories[guide ?? kind], /^#[0-9a-f]{6}$/i);
    if (kind === "model") assert.ok(guide, "内置家电和配件应各有用途标记");
  }
  for (const kind of new Set(
    Object.values(whiteFurnitureCatalog).map((item) => item.kind),
  )) {
    if (kind !== "model") assert.ok(whiteFurnitureKey({ kind }), kind);
  }
});

test("保留水槽、灶台和儿童床的结构化用途", () => {
  for (const [kind, name, use_id, key] of [
    ["counter", "水槽地柜", "counter_sink", "sinkCounter"],
    ["counter", "厨房灶台", "counter_hob", "hobCounter"],
    ["counter", "切配工作台", null, "counter"],
    ["counter", "水槽旁灶台地柜", "counter_hob", "hobCounter"],
    ["counter", "灶台旁备餐地柜", null, "counter"],
    ["bed", "成人床", "bed_kids", "bedSingle"],
  ])
    assert.equal(whiteFurnitureKey({ kind, name, use_id }), key);
  assert.equal(
    whiteFurnitureKey({ kind: "bed", name: "Twin", white_template: "bunk" }),
    "bunk",
  );
  assert.equal(
    whiteFurnitureKey({ kind: "bed", name: "上下铺", width: 1 }),
    "bedSingle",
  );
  const pinned = {
    kind: "sofa",
    asset_id: snap,
    panorama_asset: { snapshot: snap, catalog_kind: "sofa_daybed" },
  };
  assert.equal(whiteFurnitureKey(pinned), "daybed");
});
function fromAbove(key, x, z) {
  const mesh = new Mesh(
    whiteFurnitureGeometry(key, ...whiteFurnitureCatalog[key].size),
  );
  const hit =
    new Raycaster(new Vector3(x, 3, z), new Vector3(0, -1, 0)).intersectObject(
      mesh,
    ).length > 0;
  mesh.geometry.dispose();
  mesh.material.dispose();
  return hit;
}
test("左右贵妃的延伸侧相反，圆桌角外留空，方桌和床头轮廓正确", () => {
  assert.ok(fromAbove("chaiseLeft", -0.82, 0.61));
  assert.equal(fromAbove("chaiseLeft", 0.82, 0.61), false);
  assert.ok(fromAbove("chaiseRight", 0.82, 0.61));
  assert.equal(fromAbove("chaiseRight", -0.82, 0.61), false);
  assert.equal(fromAbove("roundTable", 0.51, 0.51), false);
  assert.ok(fromAbove("table", 0.7, 0.35));
  const bed = new Mesh(whiteFurnitureGeometry("bedDouble", 1.8, 2.1, 1));
  const ray = (z) =>
    new Raycaster(new Vector3(0, 2, z), new Vector3(0, -1, 0)).intersectObject(
      bed,
    )[0].point.y;
  assert.ok(ray(-1) > ray(0.9) + 0.3);
  bed.geometry.dispose();
  bed.material.dispose();
});
test("转角桌开口、淋浴入口和盆腔保持可见", () => {
  assert.equal(fromAbove("cornerDesk", 0.52, 0.4), false);
  assert.equal(fromAbove("cornerDesk", -0.58, 0.4), true);
  for (const key of ["openShower", "walkIn"]) {
    const mesh = new Mesh(whiteFurnitureGeometry(key, 1, 1, 2));
    const ray = new Raycaster(
      new Vector3(0, 1, 1),
      new Vector3(0, 0, -1),
      0,
      1.1,
    );
    assert.equal(ray.intersectObject(mesh).length, 0, key);
    mesh.geometry.dispose();
    mesh.material.dispose();
  }
  for (const key of ["basin", "sinkCounter", "tub", "toilet"]) {
    const mesh = new Mesh(whiteFurnitureGeometry(key, 1, 1, 1));
    const heightAt = (x, z) =>
      new Raycaster(
        new Vector3(x, 2, z),
        new Vector3(0, -1, 0),
      ).intersectObject(mesh)[0].point.y;
    assert.ok(heightAt(0, 0.1) + 0.09 < heightAt(0, -0.43), key);
    mesh.geometry.dispose();
    mesh.material.dispose();
  }
});
test("厨房台面变长时保留操作空间、水槽开孔和两个圆灶盘", () => {
  for (const w of [0.9, 1.8, 2.4]) {
    const sink = new Mesh(whiteFurnitureGeometry("sinkCounter", w, 0.6, 0.9));
    const hob = new Mesh(whiteFurnitureGeometry("hobCounter", w, 0.6, 0.9));
    const top = (mesh, x, z) =>
      new Raycaster(
        new Vector3(x, 2, z),
        new Vector3(0, -1, 0),
      ).intersectObject(mesh)[0].point.y;
    assert.ok(top(sink, 0.27, 0.16) < 0.75); // 矩形水槽的前角也在盆内。
    assert.ok(Math.abs(top(sink, 0.34, 0) - 0.9) < 0.001);
    for (const side of [-1, 1]) {
      const x = side * 0.74 * 0.245;
      const rim = (0.74 * (side < 0 ? 0.35 : 0.29)) / 2;
      for (const r of [rim * 0.8, rim * 1.1]) {
        assert.ok(Math.abs(top(hob, x + r, 0) - top(hob, x, r)) < 0.001);
      }
      assert.ok(top(hob, x, 0) > top(hob, 0, 0) + 0.01);
    }
    assert.ok(top(hob, 0, 0) > top(hob, w * 0.47, 0) + 0.009);
    for (const mesh of [hob, sink]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
});
test("区分默认家具、自动选中的内置原型，以及手选、实物尺寸和特殊款", () => {
  assert.equal(whiteFurnitureKey({ kind: "bed", width: 1 }), "bedSingle");
  assert.equal(whiteFurnitureKey({ kind: "bed", width: 1.8 }), "bedDouble");
  const planned = {
    kind: "sofa",
    asset_id: snap,
    panorama_asset: { snapshot: snap, catalog_kind: "sofa_chaise_right" },
  };
  assert.equal(whiteFurnitureKey(planned), "chaiseRight");
  for (const item of [
    { ...planned, asset_id: "snapshot:other" },
    { ...planned, panorama_asset: null },
    { ...planned, diy: {} },
    { ...planned, size_reference: {} },
    { ...planned, edit_hidden: true },
    { ...planned, kind: "bed" },
    {
      ...planned,
      panorama_asset: { snapshot: snap, catalog_kind: "unregistered_sofa" },
    },
    { kind: "custom" },
  ])
    assert.equal(whiteFurnitureKey(item), null);
});
test("取景使用独立网格，保持位置、朝向和语义，释放时恢复原模型", () => {
  const model = new Group(),
    material = new MeshStandardMaterial();
  const item = {
    kind: "chair",
    room_id: "dining",
    name: "餐椅",
    x: 4,
    y: 2,
    width: 0.44,
    depth: 0.46,
    height: 0.82,
    rotation: 90,
    elevation: 0.3,
  };
  const add = (index) => {
    const mesh = new Mesh(new BoxGeometry(0.12, 0.12, 0.12), material);
    mesh.userData = {
      furniture_index: index,
      room_id: "dining",
      furniture_kind: "chair",
    };
    model.add(mesh);
    return mesh;
  };
  const a = add(0),
    b = add(1),
    custom = add(2),
    diy = add(3);
  diy.userData.diy_part_id = "leg";
  const attached = add(0),
    unattached = add(1),
    customPart = add(2);
  attached.name = "renamed";
  attached.userData = { decoration_kind: "cushion", attachment_index: 0 };
  unattached.name = "renamed";
  unattached.userData = { decoration_kind: "cushion" };
  customPart.userData = { decoration_kind: "cushion", attachment_index: 2 };
  const controller = whiteFurnitureInstances(
    model,
    {
      outline: [
        { x: 0, y: 0 },
        { x: 6, y: 6 },
      ],
      furniture: [
        item,
        { ...item, x: 2, rotation: 270 },
        { ...item, asset_id: snap },
        { ...item, diy: {} },
      ],
    },
    material,
  );
  controller.set(true);
  const instances = model.children.find((o) => o.isGroup);
  assert.equal(instances.children.length, 2);
  assert.equal(custom.visible, true);
  assert.equal(diy.visible, true);
  const [first, second] = instances.children;
  assert.equal(first.geometry, second.geometry);
  assert.notEqual(first.geometry, a.geometry);
  assert.ok(first.position.distanceTo(new Vector3(1, 0.335, -1)) < 1e-7);
  assert.equal(first.rotation.y, -Math.PI / 2);
  assert.equal(second.rotation.y, -1.5 * Math.PI);
  assert.equal(first.userData.furniture_index, 0);
  assert.equal(second.userData.furniture_index, 1);
  assert.equal(a.visible, false);
  assert.equal(b.visible, false);
  assert.equal(attached.visible, false);
  assert.equal(unattached.visible, true);
  assert.equal(customPart.visible, true);
  controller.dispose();
  assert.equal(model.children.length, 7);
  for (const mesh of model.children) {
    assert.equal(mesh.visible, true);
    mesh.geometry.dispose();
  }
  material.dispose();
});

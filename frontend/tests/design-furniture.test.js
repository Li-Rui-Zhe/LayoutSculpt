import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { Box3, BoxGeometry, Group, Mesh } from "three";
import catalog from "../../assets/furniture/catalog.json" with { type: "json" };
import templates from "../../assets/white-model/furniture.json" with { type: "json" };
import { whiteFurnitureGeometry } from "../../shared/white-model/geometry.js";
import { replacementCandidates } from "../src/library/replacement.js";
import {
  applyDesignFurniture,
  designAsset,
} from "../src/viewer/designFurniture.js";
import {
  bindLiveFurniture,
  syncLiveFurniture,
} from "../src/editor/liveModel.js";

const items = catalog.items.map((entry) => ({
  ...entry,
  catalog_kind: entry.kind,
  furniture_kind: entry.furniture_kind || entry.kind,
  source: "builtin",
  placeable: true,
  model_url: "/api/library/files/" + entry.kind + "/model.glb",
}));
const assets = new Map(items.map((asset) => [asset.catalog_kind, asset]));
function template(key, size = templates[key].size, name = "") {
  const [width, depth, height] = size;
  return {
    white_template: key,
    kind: templates[key].kind,
    name,
    width,
    depth,
    height,
  };
}

test("每个有对应款的模板按参考尺寸均可试配，缺款保留原形", () => {
  for (const [key, entry] of Object.entries(templates)) {
    const asset = designAsset(template(key), { kind: "bedroom" }, assets);
    if (entry.catalog.length)
      assert.ok(entry.catalog.includes(asset?.catalog_kind), key);
    else assert.equal(asset, null, key);
  }
});

test("同一高柜按房间区分用途，衣柜按宽度选款，设备换款按模板筛选", () => {
  for (const [kind, id] of [
    ["kitchen", "pantry"],
    ["bathroom", "bath_tall"],
    ["balcony", "cleaning_cabinet"],
    ["bedroom", "cabinet"],
    ["bedroom", "wardrobe_three"],
  ]) {
    const item = template("wardrobe", assets.get(id).dimensions);
    const room = { kind, name: "南区" };
    assert.equal(designAsset(item, room, assets)?.catalog_kind, id);
    const candidates = replacementCandidates(items, item, [], room);
    assert.ok(candidates.some((i) => i.catalog_kind === id));
    if (kind !== "bedroom") assert.equal(candidates.length, 1);
  }
  assert.equal(
    designAsset(template("wardrobe"), { name: "走廊" }, assets),
    null,
  );
  for (const key of ["wallAC", "laptop", "wallBasin"]) {
    const candidates = replacementCandidates(items, template(key));
    assert.deepEqual(
      candidates.map((i) => i.catalog_kind),
      templates[key].catalog,
    );
  }
});

test("专用家具只匹配明确用途，试配保护实物、安装面及特殊比例", () => {
  const daybed = template("daybed", templates.daybed.size, "客厅两用沙发床");
  assert.equal(designAsset(daybed, {}, assets)?.catalog_kind, "sofa_daybed");
  for (const [key, id, name] of [
    ["chair", "kids_chair", "儿童椅"],
    ["sofa", "sofa_sleeper", "沙发床"],
    ["bedDouble", "bed_storage", "储物床"],
  ]) {
    const item = template(key, assets.get(id).dimensions, name);
    for (const label of [name, "My custom name", ""]) {
      const renamed = { ...item, name: label, use_id: id };
      assert.equal(designAsset(renamed, {}, assets)?.catalog_kind, id);
    }
    assert.notEqual(designAsset(item, {}, assets)?.catalog_kind, id);
  }
  for (const change of [
    { asset_id: "snapshot:example" },
    { source_asset_id: "imported" },
    { size_reference: {} },
    { diy: {} },
    { edit_hidden: true },
    { placement_surface: "wall" },
    { height: 4 },
    { depth: 0 },
    { white_template: "__proto__" },
    { kind: "bed" },
  ])
    assert.equal(
      designAsset({ ...template("sofa"), ...change }, {}, assets),
      null,
    );
  assert.equal(
    designAsset(template("rug", [3.5, 2, 0.02]), {}, assets)?.catalog_kind,
    "rug",
  );
});

test("窄柜和壁挂盆按尺寸细化，保留旋转、占地与龙头高度，并保护实物", async (t) => {
  const scene = new Group();
  const furniture = [
    template("counter", [0.38, 0.6, 0.9]),
    template("sinkCounter", [0.65, 0.6, 0.9]),
    template("hobCounter", [0.6, 0.55, 0.88]),
    { ...template("wallBasin", [0.4, 0.32, 0.24]), placement_surface: "wall" },
    { ...template("counter", [0.42, 0.6, 0.9]), size_reference: {} },
    { ...template("wallBasin"), placement_surface: "floor" },
    template("sinkCounter", [0.3, 0.6, 0.9]),
  ];
  const originals = furniture.map((item, index) => {
    const { white_template, width, depth, height } = item;
    const mesh = new Mesh(
      whiteFurnitureGeometry(white_template, width, depth, height),
    );
    mesh.userData = { white_template, furniture_index: index };
    mesh.rotation.y = Math.PI / 2;
    mesh.position.set(index * 2, index === 3 ? 0.65 : 0, 0);
    scene.add(mesh);
    return mesh;
  });
  const before = originals.map((mesh) => new Box3().setFromObject(mesh, true));
  t.mock.method(globalThis, "fetch", async () => Response.json({ items }));
  await applyDesignFurniture(scene, { furniture });
  const count = scene.children.length;
  await applyDesignFurniture(scene, { furniture });
  assert.equal(scene.children.length, count);
  for (const [index, mesh] of originals.entries()) {
    if (index >= 4) {
      assert.equal(mesh.parent, scene);
      continue;
    }
    assert.equal(mesh.parent, null);
    const parts = scene.children.filter(
      (node) => node.userData.furniture_index === index,
    );
    assert.ok(parts.length >= 2);
    const box = new Box3();
    for (const part of parts) {
      assert.equal(
        part.userData.parametric_template,
        furniture[index].white_template,
      );
      box.expandByObject(part, true);
    }
    assert.ok(box.min.distanceTo(before[index].min) < 1e-5);
    assert.ok(box.max.distanceTo(before[index].max) < 1e-5);
  }
});

test("编辑草稿按更改后的房间用途选高柜，与已保存布局一致", async (t) => {
  const item = {
    ...template("wardrobe", assets.get("pantry").dimensions),
    room_id: "a",
  };
  const layout = {
    rooms: [{ id: "a", kind: "bedroom" }],
    room_uses: { a: "kitchen" },
  };
  const requested = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url === "/api/library/assets") return Response.json({ items });
    requested.push(url);
    return new Response(null, { status: 404 });
  });
  for (const source of [
    { layout, furniture: { items: [item] } },
    { ...layout, furniture: [item] },
  ]) {
    const scene = new Group();
    const mesh = new Mesh(new BoxGeometry());
    mesh.userData = {
      white_template: "wardrobe",
      room_id: "a",
      furniture_index: 0,
    };
    scene.add(mesh);
    await applyDesignFurniture(scene, source);
  }
  assert.deepEqual(requested, Array(2).fill(assets.get("pantry").model_url));
});

test("实测 GLB 复用不同方向的高柜，单款失败和来源不符保留原件，编辑仍可单独移动", async (t) => {
  const scene = new Group();
  const room = { id: "r", kind: "kitchen" };
  const furniture = [];
  const add = (item, metadata = {}) => {
    const i = furniture.length;
    const { width, height, depth } = item;
    const mesh = new Mesh(
      new BoxGeometry(width, height, depth).translate(0, height / 2, 0),
    );
    mesh.position.set(i, 0.135, -1);
    mesh.rotation.y = (-i * Math.PI) / 2;
    mesh.userData = {
      white_template: item.white_template,
      room_id: "r",
      furniture_index: i,
      ...metadata,
    };
    scene.add(mesh);
    furniture.push({
      ...item,
      room_id: "r",
      x: i + 4,
      y: 3,
      elevation: 0.1,
      rotation: i * 90,
    });
    return mesh;
  };
  const cabinet = template("wardrobe", [0.65, 0.53, 2]);
  const bounds = [add(cabinet), add(cabinet)].map((mesh) =>
    new Box3().setFromObject(mesh, true),
  );
  const untouched = [
    add(template("sofa")),
    add(cabinet, { room_id: "other" }),
    add(cabinet, { asset_id: "snapshot:example" }),
    add(cabinet, { diy_part_id: "leg" }),
    add(cabinet, { furniture_kind: "chair" }),
  ];
  const layout = {
    rooms: [room],
    furniture,
    outline: [
      { x: 0, y: 0 },
      { x: 8, y: 8 },
    ],
  };
  const saved = structuredClone(layout);
  const pantry = await readFile(
    new URL("../../assets/furniture/glb/pantry.glb", import.meta.url),
  );
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url === "/api/library/assets") return Response.json({ items });
    requests.push(url);
    return url === assets.get("pantry").model_url
      ? new Response(pantry)
      : new Response(null, { status: 404 });
  });
  await applyDesignFurniture(scene, layout);
  assert.deepEqual(layout, saved);
  assert.deepEqual(
    requests.sort(),
    ["pantry", "sofa"].map((id) => assets.get(id).model_url),
  );
  for (const mesh of untouched) assert.equal(mesh.parent, scene);
  const doc = { layout, furniture: { items: furniture } };
  const groups = bindLiveFurniture(scene, doc);
  for (const [index, expected] of bounds.entries()) {
    const group = groups.get(String(index));
    assert.equal(group.children[0].userData.builtin_kind, "pantry");
    const box = new Box3().setFromObject(group, true);
    assert.ok(box.min.distanceTo(expected.min) < 1e-5);
    assert.ok(box.max.distanceTo(expected.max) < 1e-5);
  }
  furniture[1].x += 1;
  syncLiveFurniture(groups, doc);
  assert.equal(groups.get("0").position.x, 0);
  assert.equal(groups.get("1").position.x, 2);
});

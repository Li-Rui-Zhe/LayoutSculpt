import test from "node:test";
import { Group, Texture, TextureLoader } from "three";
import { buildDesignParts } from "../src/diy/designParts.js";
import { modelResources } from "../src/viewer/modelResources.js";
import assert from "node:assert/strict";
import { restoreDiyHistory } from "../src/diy/draftRecovery.js";
import { currentDiyIndex } from "../src/editor/editorObjects.js";
import {
  newPart,
  designBounds,
  designIssues,
  placedDesign,
  updatePlacedDesign,
  materialPresets,
} from "../src/diy/design.js";
import { chooseModel, selectableModel } from "../src/hooks/modelSelection.js";

test("同材质部件只加载一张贴图，移除网格后仍能完整释放", (t) => {
  const load = t.mock.method(
    TextureLoader.prototype,
    "load",
    () => new Texture(),
  );
  const group = new Group();
  const renderer = { capabilities: { getMaxAnisotropy: () => 4 } };
  const parts = [0, 1, 2].map((x) => ({
    ...newPart(),
    x,
    material_id: "furniture-oak",
  }));
  buildDesignParts({ group, renderer }, { parts });
  assert.equal(load.mock.callCount(), 1);
  const texture = group.children[0].material.map;
  assert.ok(group.children.every((mesh) => mesh.material.map === texture));
  const dispose = t.mock.method(texture, "dispose");
  const release = modelResources(group);
  group.clear();
  release();
  release();
  assert.equal(dispose.mock.callCount(), 1);
});

test("DIY旋转尺寸、字段校验和独立户型副本", () => {
  const design = {
    name: "边桌",
    category: "furniture",
    parts: [
      { ...newPart(), width: 1.2, depth: 0.6, height: 0.75, rotation: 90 },
    ],
  };
  const dims = designBounds(design).dimensions;
  assert.ok(Math.abs(dims[0] - 0.6) < 1e-8);
  assert.ok(Math.abs(dims[1] - 1.2) < 1e-8);
  assert.deepEqual(designIssues(design), []);
  const placed = placedDesign(design, { x: 2, y: 3 }, "living");
  design.parts[0].color = "#ffffff";
  assert.notEqual(placed.diy.parts[0].color, design.parts[0].color);
  assert.equal(placed.kind, "custom");
  design.parts[0].width = 6;
  design.parts[0].depth = 6;
  design.parts[0].rotation = 45;
  assert.ok(designIssues(design).some((m) => m.includes("组合")));
  assert.throws(() => placedDesign(design, { x: 0, y: 0 }, "living"));
  design.parts[0].x = NaN;
  assert.ok(designIssues(design).some((m) => m.includes("范围")));
});

test("修改户型中 DIY 部件默认保留整体缩放和位置，允许明确使用原生尺寸", () => {
  const design = { name: "柜子", category: "furniture", parts: [newPart()] };
  const item = {
    ...placedDesign(design, { x: 3, y: 4 }, "living"),
    width: 2,
    depth: 1,
    height: 1.5,
    rotation: 90,
  };
  const changed = structuredClone(design);
  Object.assign(changed.parts[0], materialPresets[0]);
  delete changed.parts[0].name;
  changed.parts[0].name = "新柜门";
  changed.parts[0].width = 1.2;
  const kept = updatePlacedDesign(item, changed);
  assert.deepEqual(
    [kept.width, kept.depth, kept.height, kept.x, kept.y, kept.rotation],
    [2, 1, 1.5, 3, 4, 90],
  );
  const natural = updatePlacedDesign(item, changed, false);
  assert.equal(natural.width, 1.2);
  assert.notDeepEqual(kept.diy, item.diy);
  changed.parts[0].color = "#ffffff";
  assert.notEqual(kept.diy.parts[0].color, changed.parts[0].color);
  assert.deepEqual(designIssues(kept.diy), []);
});

test("编辑户型 DIY 期间跨页合并后按原对象定位，防止写入同位置的其他家具", () => {
  const diy = { name: "书桌", category: "furniture", parts: [newPart()] };
  const original = { kind: "custom", edit_id: "desk", diy };
  const target = structuredClone(original);
  const other = { ...original, edit_id: "other" };
  const doc = { furniture: { items: [other, target] } };
  assert.equal(currentDiyIndex(doc, original), 1);
  target.edit_locked = true;
  assert.throws(() => currentDiyIndex(doc, original), /已锁定/);
  target.edit_locked = false;
  target.diy.parts[0].width = 1;
  assert.throws(() => currentDiyIndex(doc, original), /已变化/);
  doc.furniture.items.pop();
  assert.throws(() => currentDiyIndex(doc, original), /已变化/);
});

test("DIY可选纯文本模型，户型识别仍要求图片能力", () => {
  const text = { id: "text", supports_image: false },
    image = { id: "image", supports_image: true };
  const catalog = { items: [text, image], default_model: "text" };
  assert.equal(selectableModel(text), false);
  assert.equal(selectableModel(text, false), true);
  assert.equal(chooseModel(catalog, "text", false), "text");
  assert.equal(chooseModel(catalog, "text"), "image");
});

test("DIY 刷新恢复撤销与重做，基线改变时不串用历史", () => {
  const base = { name: "餐椅", category: "furniture", parts: [newPart()] };
  const present = { ...base, name: "餐椅修改" };
  const future = { ...present, name: "餐椅定稿" };
  const cached = {
    document: present,
    baseDocument: base,
    history: { past: [base], future: [future] },
  };
  assert.deepEqual(restoreDiyHistory(cached, present, base), {
    past: [base],
    present,
    future: [future],
  });
  assert.deepEqual(restoreDiyHistory(cached, present, future).past, []);
  assert.deepEqual(restoreDiyHistory(cached, future, base).future, []);
});

test("恢复 DIY 草稿时拒绝无效类别、形状、标识与分组，避免部件树渲染失败", () => {
  const source = { name: "边桌", category: "furniture", parts: [newPart()] };
  assert.ok(designIssues({ ...source, category: "toString" }).length);
  for (const change of [
    { shape: "constructor" },
    { id: undefined },
    { id: 12 },
    { edit_group: { folder: "桌腿" } },
    { edit_group: "桌".repeat(121) },
  ]) {
    const invalid = { ...source, parts: [{ ...source.parts[0], ...change }] };
    assert.ok(designIssues(invalid).length);
    const cached = {
      document: source,
      baseDocument: source,
      history: { past: [invalid], future: [] },
    };
    assert.deepEqual(restoreDiyHistory(cached, source, source).past, []);
  }
});

test("DIY 素材与部件按 Unicode 码点校验名称长度", () => {
  const name = "𠮷".repeat(60);
  const design = {
    name,
    category: "furniture",
    parts: [{ ...newPart(), name }],
  };
  assert.deepEqual(designIssues(design), []);
  assert.ok(designIssues({ ...design, name: name + "A" }).length);
});

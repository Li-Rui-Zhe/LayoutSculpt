import test from "node:test";
import assert from "node:assert/strict";
import { followAttachments } from "../src/editor/attachments.js";
import {
  replaceFurniture,
  replacementCandidates,
} from "../src/library/replacement.js";

const snapshot = (char) => `snapshot:${char.repeat(64)}`;
test("未指定分类时按家具类型查找替换款", () => {
  const current = { kind: "sofa" };
  const sofa = { placeable: true, family: "sofa", furniture_kind: "sofa" };
  const bed = { placeable: true, family: "bed", furniture_kind: "bed" };
  assert.deepEqual(replacementCandidates([sofa, bed], current), [sofa]);
});

function document() {
  return {
    layout: {
      outline: [],
      rooms: [
        {
          id: "r",
          polygon: [
            { x: 0, y: 0 },
            { x: 5, y: 0 },
            { x: 5, y: 4 },
            { x: 0, y: 4 },
          ],
        },
      ],
      walls: [],
      openings: [],
    },
    furniture: {
      items: [
        {
          kind: "sofa",
          name: "客厅沙发",
          x: 2.5,
          y: 2,
          room_id: "r",
          rotation: 90,
          width: 2,
          depth: 0.8,
          height: 0.8,
          elevation: 0.1,
          edit_id: "keep",
          edit_group: "living",
          asset_id: snapshot("a"),
          source_asset_id: `file:${"a".repeat(24)}`,
          asset_family: "sofa",
        },
      ],
      notes: [],
    },
  };
}
const template = {
  kind: "sofa",
  name: "圆润双人款",
  width: 1.8,
  depth: 0.85,
  height: 0.82,
  elevation: 0,
  asset_id: snapshot("b"),
  source_asset_id: `file:${"b".repeat(24)}`,
  asset_family: "sofa",
  diy: null,
};

test("换款保留对象身份、位置朝向和离地高度，使用原始尺寸且不修改原稿", () => {
  const original = document(),
    before = structuredClone(original);
  const next = replaceFurniture(original, 0, template),
    item = next.furniture.items[0];
  assert.deepEqual(original, before);
  for (const key of [
    "x",
    "y",
    "room_id",
    "rotation",
    "elevation",
    "edit_id",
    "edit_group",
    "name",
  ])
    assert.equal(item[key], original.furniture.items[0][key]);
  assert.equal(item.asset_id, snapshot("b"));
  assert.deepEqual([item.width, item.depth, item.height], [1.8, 0.85, 0.82]);
  assert.equal(next.furniture.items.length, 1);
});

test("壁挂家具换款识别相差整圈的等效朝向并保留原角度", () => {
  const doc = document();
  doc.layout.walls.push({
    id: "left", start: { x: 0, y: 0 }, end: { x: 0, y: 4 },
    thickness: 0.2, height: 2.8,
  });
  const tv = { kind: "wall_television", width: 1, depth: 0.1, height: 0.65 };
  Object.assign(doc.furniture.items[0], tv, { x: 0.158, y: 2, rotation: 270, elevation: 1 });
  const next = replaceFurniture(doc, 0, tv);
  assert.equal(next.furniture.items[0].rotation, 270);
});

test("换款时自动名称跟随新素材，手动名称即使与原款同名也保留", () => {
  const doc = document();
  const item = doc.furniture.items[0];
  item.name = "沙发";
  const next = { ...template, auto_name: true };
  for (const automatic of [true, false]) {
    item.auto_name = automatic;
    const replaced = replaceFurniture(doc, 0, next).furniture.items[0];
    assert.equal(replaced.auto_name, automatic);
    assert.equal(replaced.name, automatic ? template.name : "沙发");
  }
});

test("跟随餐桌的椅子换款后仍然跟随原餐桌", () => {
  const doc = document();
  const chair = { kind: "chair", width: 0.45, depth: 0.45, height: 0.8 };
  doc.furniture.items = [
    { ...chair, kind: "table", room_id: "r", x: 2, y: 2, rotation: 0, edit_id: "table" },
    { ...chair, room_id: "r", x: 2, y: 3, rotation: 0, edit_id: "chair", parent_furniture_id: "table" },
  ];
  const replaced = replaceFurniture(doc, 1, { ...chair, width: 0.5 });
  const moved = structuredClone(replaced);
  moved.furniture.items[0].x += 1;
  const result = followAttachments(replaced, moved).furniture.items[1];
  assert.equal(result.parent_furniture_id, "table");
  assert.equal(result.x, 3);
  assert.equal(result.width, 0.5);
});

test("换款拒绝越界、碰撞和锁定，90 件上限不阻止原位替换", () => {
  const doc = document();
  assert.throws(
    () => replaceFurniture(doc, 0, { ...template, width: 6 }),
    /边界/,
  );
  doc.furniture.items.push({
    ...template,
    x: 2.5,
    y: 2,
    room_id: "r",
    rotation: 0,
  });
  assert.throws(() => replaceFurniture(doc, 0, template), /重叠/);
  doc.furniture.items = [doc.furniture.items[0]];
  doc.furniture.items[0].edit_locked = true;
  assert.throws(() => replaceFurniture(doc, 0, template), /解锁/);
  doc.furniture.items[0].edit_locked = false;
  doc.furniture.items.push(
    ...Array.from({ length: 89 }, () => ({
      kind: "rug",
      room_id: "r",
      x: 1,
      y: 1,
      width: 0.1,
      depth: 0.1,
      height: 0.02,
      rotation: 0,
    })),
  );
  assert.equal(replaceFurniture(doc, 0, template).furniture.items.length, 90);
});

test("候选按品类而非 model 通用类型聚合，隐藏归档款且改名不影响候选", () => {
  const items = [
    {
      id: "computer",
      name: "台式电脑",
      family: "computer",
      furniture_kind: "model",
      placeable: true,
    },
    {
      id: "laptop",
      name: "笔记本电脑",
      family: "computer",
      furniture_kind: "model",
      placeable: true,
    },
    {
      id: "rack",
      name: "晾衣架",
      family: "dryingRack",
      furniture_kind: "model",
      placeable: true,
    },
  ];
  items[0].catalog_kind = "desktop";
  assert.deepEqual(
    replacementCandidates(
      items,
      {
        kind: "model",
        asset_id: "snapshot:1",
        asset_family: "dryingRack",
        panorama_asset: { snapshot: "snapshot:1", catalog_kind: "desktop" },
      },
      ["computer"],
    ).map((i) => i.id),
    ["laptop"],
  );
  assert.deepEqual(
    replacementCandidates(items, { kind: "model", asset_family: "computer" }).map(
      (i) => i.id,
    ),
    ["computer", "laptop"],
  );
  assert.deepEqual(
    replacementCandidates(
      items,
      { kind: "model", name: "晾衣架", source_asset_id: "computer" },
      ["laptop"],
    ).map((i) => i.id),
    ["computer"],
  );
});

import test from "node:test";
import assert from "node:assert/strict";
import { deliveryState } from "../src/components/deliveryState.js";
import { removeObject, splitRoom, toDraft } from "../src/editor/geometry.js";

const layout = {
  title: "户型",
  confidence: 1,
  scale_note: "米",
  warnings: [],
  outline: [
    { x: 0, y: 0 },
    { x: 4, y: 0 },
    { x: 4, y: 4 },
    { x: 0, y: 4 },
  ],
  walls: [],
  rooms: [],
  openings: [],
  furniture: [],
};
test("损坏的本地或服务端草稿不能用于导出，也不能静默下载旧版本", () => {
  const invalid = { version: 1, document: { layout: {} } };
  const valid = { document: toDraft(layout) };
  for (const [local, remote] of [
    [invalid, valid],
    [valid, invalid],
    [{ ...valid, baseDocument: invalid.document }, valid],
  ])
    assert.deepEqual(deliveryState(local, remote, layout), { unavailable: true });
  assert.equal(deliveryState(null, { document: null }, layout).changed, false);
});
test("导出比较包含未同步本地修改，不因编辑标识触发重建", () => {
  const original = toDraft(layout);
  const local = structuredClone(original);
  local.layout.edit_id = "selection";
  assert.equal(deliveryState({ document: local }, {}, layout).changed, false);
  local.layout.title = "修改后的标题";
  assert.equal(deliveryState({ document: local }, {}, layout).changed, true);
});
test("导出合并独立修改，同字段冲突不能被默默覆盖", () => {
  const original = toDraft(layout),
    local = structuredClone(original),
    remote = structuredClone(original);
  local.layout.title = "本地";
  remote.layout.scale_note = "已校准";
  const merged = deliveryState(
    { document: local, baseDocument: original },
    { document: remote },
    layout,
  );
  assert.equal(merged.conflict, false);
  assert.equal(merged.document.layout.title, "本地");
  assert.equal(merged.document.layout.scale_note, "已校准");
  remote.layout.title = "远端";
  assert.equal(
    deliveryState(
      { document: local, baseDocument: original },
      { document: remote },
      layout,
    ).conflict,
    true,
  );
});

test("房间用途随草稿、拆分和删除同步，保留原图类型", () => {
  const polygon = layout.outline;
  const data = {
    ...layout,
    rooms: [{ id: "a", kind: "bedroom", name: "主卧", polygon }],
    room_uses: { a: "study" },
  };
  const draft = toDraft(data);
  assert.deepEqual(draft.layout.room_uses, { a: "study" });
  const split = splitRoom(draft, 0, "x", 2, "b");
  assert.deepEqual(split.layout.room_uses, { a: "study", b: "study" });
  const removed = removeObject(split, { type: "rooms", index: 0 });
  assert.deepEqual(removed.layout.room_uses, { b: "study" });
  assert.equal(removed.layout.rooms[0].kind, "bedroom");
  assert.deepEqual(data.room_uses, { a: "study" });
});

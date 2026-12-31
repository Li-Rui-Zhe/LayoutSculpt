import test from "node:test";
import assert from "node:assert/strict";
import { restoreHistory, undoSteps } from "../src/editor/draftHistory.js";
import { acknowledgeDraft, saveHistory } from "../src/hooks/historyStorage.js";
import { currentDeleteTarget } from "../src/editor/editorObjects.js";
import { restoreDraft } from "../src/hooks/restoreDraft.js";
import { changeLanguage } from "../src/i18n/index.js";
import { firstNewProblem, problems, polygonArea } from "../src/editor/geometry.js";
import { roomRepairs, overlapPaths } from "../src/editor/roomRepair.js";

const rect = (x, right, y = 0, top = 5) => [
  { x, y },
  { x: right, y },
  { x: right, y: top },
  { x, y: top },
];
const doc = () => ({
  layout: {
    rooms: [
      { id: "a", edit_id: "a", name: "客厅", polygon: rect(0, 4.2) },
      { id: "b", edit_id: "b", name: "餐厅", polygon: rect(4, 8) },
    ],
    outline: rect(0, 8),
    walls: [],
    openings: [],
    lights: [],
  },
  furniture: { items: [] },
});
function repairs(d) {
  const issues = problems(d);
  return roomRepairs(
    d,
    issues.find((i) => i.code === "room_overlap"),
    issues,
  );
}
test("重叠归属可选，修复不修改草稿且不改变总占地", () => {
  const d = doc();
  const choices = repairs(d);
  assert.equal(choices.length, 2);
  assert.equal(overlapPaths(d.layout.rooms, problems(d)).length, 1);
  for (const { next } of choices) {
    assert.deepEqual(problems(next), []);
    assert.equal(
      next.layout.rooms.reduce((n, r) => n + polygonArea(r.polygon), 0),
      40,
    );
  }
  assert.deepEqual(d, doc());
});
test("锁定、分裂、挖洞均不提供破坏性修复", () => {
  const d = doc();
  d.layout.rooms[0].edit_locked = true;
  assert.deepEqual(
    repairs(d).map((c) => c.name),
    ["客厅"],
  );
  d.layout.rooms[0].edit_locked = false;
  d.layout.rooms[0].polygon = rect(0, 8);
  for (const inside of [rect(3, 5), rect(3, 5, 1, 4)]) {
    d.layout.rooms[1].polygon = inside;
    assert.deepEqual(repairs(d), []);
  }
});
test("多步回退保留完整重做顺序", () => {
  const h = { past: [0, 1, 2, 3], present: 4, future: [6, 5] };
  assert.deepEqual(undoSteps(h, 3), {
    past: [0],
    present: 1,
    future: [6, 5, 4, 3, 2],
  });
  assert.equal(undoSteps(h, 5), h);
});
test("刷新可恢复历史，服务端内容或原方案变更后不沿用旧记录", () => {
  const present = doc(),
    base = doc(),
    past = doc();
  past.layout.rooms[0].polygon = rect(0, 4);
  const saved = {
    generatedBase: base,
    document: present,
    history: { past: [past], future: [past] },
  };
  assert.equal(restoreHistory(saved, doc(), doc()).future.length, 1);
  const reordered = { furniture: present.furniture, layout: present.layout };
  assert.deepEqual(restoreHistory(saved, reordered, reordered).past, [past]);
  assert.deepEqual(restoreHistory(saved, past, base).past, []);
  assert.deepEqual(restoreHistory(saved, present, past).past, []);
});
test("历史占满存储时优先保留当前文档", () => {
  let stored;
  const storage = {
    setItem(k, str) {
      if (JSON.parse(str).history) throw Error("quota");
      stored = JSON.parse(str);
    },
  };
  saveHistory(storage, "k", { document: doc() }, { past: [doc()], future: [] });
  assert.deepEqual(stored, { document: doc() });
});

test("迟到的保存回执保留另一标签页的合并基线和同页的新改动", () => {
  const base = doc();
  const remote = doc();
  remote.layout.rooms[0].name = "Office";
  const local = doc();
  local.layout.rooms[1].name = "Kitchen";
  let stored;
  const storage = {
    getItem: () => stored,
    setItem: (_, value) => {
      stored = value;
    },
  };
  const history = { past: [base], future: [] };
  saveHistory(
    storage,
    "draft",
    { editorId: "B", document: local, baseDocument: base },
    history,
  );
  const before = stored;
  acknowledgeDraft(storage, "draft", "A", {
    baseDocument: remote,
    syncedRevision: 2,
  });
  acknowledgeDraft(storage, "draft", "A", { syncedDocument: remote });
  assert.equal(stored, before);
  const merged = restoreDraft(JSON.parse(stored), { document: remote }, base);
  assert.equal(merged.conflict, false);
  assert.deepEqual(
    merged.document.layout.rooms.map((room) => room.name),
    ["Office", "Kitchen"],
  );

  const earlier = doc();
  earlier.layout.rooms[1].name = "Dining";
  acknowledgeDraft(storage, "draft", "B", {
    baseDocument: earlier,
    syncedRevision: 3,
  });
  assert.deepEqual(JSON.parse(stored), {
    editorId: "B",
    document: local,
    baseDocument: earlier,
    syncedRevision: 3,
    history,
  });
});

test("跨页合并后同索引换了家具或已消失，原删除确认立即失效", () => {
  const base = doc();
  base.furniture.items = ["A", "B", "C"].map((edit_id) => ({ edit_id, x: 1 }));
  const local = structuredClone(base);
  local.furniture.items[2].x = 2;
  const request = { type: "furniture", index: 1, target: "B" };
  assert.equal(currentDeleteTarget(local, request), request);
  const remote = structuredClone(base);
  remote.furniture.items.shift();
  const merged = restoreDraft(
    { document: local, baseDocument: base },
    { document: remote },
    base,
  );
  assert.equal(merged.conflict, false);
  assert.equal(merged.document.furniture.items[1].edit_id, "C");
  assert.equal(currentDeleteTarget(merged.document, request), null);
  assert.equal(currentDeleteTarget(doc(), request), null);
});

test("历史中存在坏记录时保留连续可用的撤销步骤和重做记录", () => {
  const present = doc();
  const saved = {
    document: present,
    generatedBase: doc(),
    history: { past: [doc(), null, doc()], future: [doc()] },
  };
  const restored = restoreHistory(saved, present, doc());
  assert.equal(restored.past.length, 1);
  assert.equal(restored.future.length, 1);
});

test("同名房间切换语言后仍按冲突对象识别新增问题", async () => {
  const d = doc();
  d.layout.rooms.push({ id: "c", name: "客厅", polygon: rect(8, 10) });
  d.layout.outline = rect(0, 10);
  const before = problems(d);
  try {
    await changeLanguage("en");
    d.layout.rooms[0].name = "Living";
    assert.equal(firstNewProblem(before, problems(d)), undefined);
    d.layout.rooms[2].polygon = rect(7, 10);
    const added = firstNewProblem(before, problems(d));
    assert.equal(added.code, "room_overlap");
    assert.equal(added.index, 2);
    assert.equal(added.otherIndex, 1);
  } finally {
    await changeLanguage("zh");
  }
});

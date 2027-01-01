import test from "node:test";
import assert from "node:assert/strict";
import { sampleRooms, viewLabels } from "../src/sampleLabels.js";

test("showcase rooms and saved views switch languages without renaming project data", () => {
  const names = [
    "开放厨房",
    "餐厅",
    "客厅",
    "花园露台",
    "主卧",
    "书房",
    "浴室",
  ];
  const rooms = names.map((name, id) => Object.freeze({ id, name }));
  const english = sampleRooms(rooms, "en");
  assert.deepEqual(
    english.map((room) => room.name),
    [
      "Open kitchen",
      "Dining room",
      "Living room",
      "Garden terrace",
      "Primary bedroom",
      "Study",
      "Bathroom",
    ],
  );
  assert.deepEqual(sampleRooms(english, "zh"), rooms);
  const view = {
    projectId: "sample",
    title: "林间光庭 · 设计师私宅",
    roomName: "主卧",
  };
  assert.equal(viewLabels(view, "en").roomName, "Primary bedroom");
  assert.deepEqual(viewLabels(viewLabels(view, "en"), "zh"), view);
  const imported = { ...view, title: "custom.glb" };
  assert.equal(viewLabels(imported, "en"), imported);
  const userView = { ...view, projectId: "custom" };
  assert.equal(viewLabels(userView, "en"), userView);
});

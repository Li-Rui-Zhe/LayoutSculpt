import test from "node:test";
import assert from "node:assert/strict";
import { createPickCycle } from "../src/editor/objectPicking.js";

test("重复点选按前后顺序循环，忽略同一对象的多次命中", () => {
  const cycle = createPickCycle();
  const lamp = { type: "lights", index: 0 };
  const table = { type: "furniture", index: 0 };
  const floor = { type: "rooms", index: 1 };
  const stack = [lamp, { ...lamp }, table, floor];
  const point = { clientX: 50, clientY: 70, timeStamp: 0 };
  assert.deepEqual(cycle(stack, point, null), lamp);
  assert.deepEqual(
    cycle(stack, { ...point, clientX: 52, timeStamp: 200 }, lamp),
    table,
  );
  assert.deepEqual(cycle(stack, { ...point, timeStamp: 400 }, table), floor);
  assert.deepEqual(cycle(stack, { ...point, timeStamp: 600 }, floor), lamp);
  assert.deepEqual(cycle(stack, { ...point, timeStamp: 2500 }, lamp), lamp);
  assert.deepEqual(
    cycle(stack, { ...point, clientY: 90, timeStamp: 2600 }, lamp),
    lamp,
  );
  assert.equal(cycle([], point, lamp), null);
  assert.deepEqual(cycle(stack, point, null), lamp);
});

test("选到底层对象后仅在原点击处优先拖动它", () => {
  const pick = createPickCycle();
  const lamp = { type: "lights", index: 2 };
  const bed = { type: "furniture", index: 4 };
  const point = { clientX: 100, clientY: 80, timeStamp: 20 };
  pick([lamp, bed], point, null);
  assert.equal(pick.preferSelected(point, lamp), false);
  pick([lamp, bed], { ...point, timeStamp: 320 }, lamp);
  assert.equal(pick.preferSelected(point, bed), true);
  assert.equal(pick.preferSelected({ ...point, clientY: 120 }, bed), false);
  assert.equal(pick.preferSelected(point, lamp), false);
});

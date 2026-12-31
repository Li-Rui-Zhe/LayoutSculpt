import test from "node:test";
import assert from "node:assert/strict";
import { canvasPoint, paintMark, writeArtwork } from "../src/diy/paintTools.js";

test("中间一笔 PNG 编码失败时，更早的慢写入也不能覆盖最新画稿", async (t) => {
  const original = globalThis.indexedDB;
  t.after(() => { globalThis.indexedDB = original; });
  const writes = [];
  globalThis.indexedDB = {
    open() {
      const request = {
        result: {
          close() {},
          transaction() {
            const tx = {
              objectStore: () => ({ put: (record) => writes.push(record) }),
            };
            queueMicrotask(() => tx.oncomplete());
            return tx;
          },
        },
      };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  };
  let finish;
  const slow = new Promise((resolve) => { finish = resolve; });
  const first = writeArtwork("floor", slow);
  const failed = writeArtwork("floor", Promise.reject(Error("编码失败")));
  const handled = assert.rejects(failed, /编码失败/);
  const last = writeArtwork("floor", "最新画稿");
  await new Promise((resolve) => setImmediate(resolve));
  finish("初稿");
  await Promise.all([first, handled, last]);
  assert.deepEqual(writes, ["初稿", "最新画稿"]);
});

test("缩放画布坐标按真实纹理尺寸映射并限制边界", () => {
  const rect = { left: 100, top: 50, width: 512, height: 512 };
  assert.deepEqual(canvasPoint(rect, 356, 306), { x: 512, y: 512 });
  assert.deepEqual(canvasPoint(rect, -10, 999), { x: 0, y: 1024 });
});

function context() {
  const offsets = [],
    ellipses = [],
    composites = [];
  return {
    offsets,
    ellipses,
    composites,
    save() {},
    restore() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
    rect() {},
    translate(x, y) {
      offsets.push([x, y]);
    },
    ellipse(...args) {
      ellipses.push(args);
    },
    set globalCompositeOperation(value) {
      composites.push(value);
    },
  };
}

test("跨边笔迹只补画实际触及的邻块，中间笔迹只画一次", () => {
  const ctx = context(),
    p = { x: 0, y: 0 };
  paintMark(
    ctx,
    p,
    { x: 20, y: 20 },
    { tool: "brush", color: "#aaaaaa", width: 4, opacity: 0.5 },
  );
  assert.deepEqual(ctx.offsets, [
    [0, 0],
    [0, 1024],
    [1024, 0],
    [1024, 1024],
  ]);
  assert.ok(ctx.offsets.some(([x, y]) => x === 1024 && y === 0));
  ctx.offsets.length = 0;
  paintMark(
    ctx,
    { x: 200, y: 300 },
    { x: 250, y: 350 },
    { tool: "brush", width: 10 },
  );
  assert.deepEqual(ctx.offsets, [[0, 0]]);
  ctx.offsets.length = 0;
  paintMark(ctx, p, p, { tool: "eraser", width: 10, wrap: false });
  assert.deepEqual(ctx.offsets, [[0, 0]]);
  assert.equal(ctx.composites.at(-1), "destination-out");
});

test("反向拖拽和零距离椭圆不产生负半径或异常", () => {
  const ctx = context();
  paintMark(
    ctx,
    { x: 100, y: 100 },
    { x: 20, y: 40 },
    { tool: "ellipse", width: 5, wrap: false },
  );
  assert.deepEqual(ctx.ellipses[0].slice(0, 4), [60, 70, 40, 30]);
  paintMark(
    ctx,
    { x: 0, y: 0 },
    { x: 0, y: 0 },
    { tool: "ellipse", width: 5, wrap: false },
  );
  assert.ok(ctx.ellipses[1][2] > 0);
});

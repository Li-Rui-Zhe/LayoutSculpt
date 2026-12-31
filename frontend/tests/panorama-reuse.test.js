import test from "node:test";
import assert from "node:assert/strict";
import {
  editAncestors,
  matchesSavedView,
  samePanoramaPixels,
} from "../src/components/panoramaReuse.js";

test("相同视角的历史风格只渲染一次，逐张核对区域图并识别文件丢失", async (t) => {
  const saved = new Map();
  for (const name of ["fetch", "document", "createImageBitmap"])
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  t.after(() => {
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  const picture = (color) => ({ width: 2, height: 1, color, close() {} });
  globalThis.createImageBitmap = async (blob) => blob;
  globalThis.document = {
    createElement: () => ({
      getContext: () => ({
        drawImage(image) { this.color = image.color; },
        getImageData() { return { data: [this.color, 0, 0, 255] }; },
      }),
    }),
  };
  let views = 0, guides = 0;
  const project = {
    referenceForComparison() {
      views++;
      return picture(42);
    },
    async captureGuide() {
      guides++;
      return picture(88);
    },
  };
  globalThis.fetch = async (url) => {
    if (url.includes("/missing/")) return { status: 404 };
    const color = url === "view" ? 42 : url.includes("/moved/") ? 220 : 88;
    return { ok: true, blob: async () => picture(color) };
  };
  const signal = new AbortController().signal;
  const cache = new Map();
  const check = (id, has_guide = true) => matchesSavedView(
    project, "living", { id, has_guide, context: { rotation: 90 }, view_url: "view" }, signal, cache,
  );
  assert.equal(await check("warm"), true);
  assert.equal(await check("modern"), true);
  assert.deepEqual([views, guides], [1, 1]);
  assert.equal(await check("moved"), false);
  assert.equal(await check("missing"), false);
  assert.equal(await check("missing", false), false);
});

test("全景比对容忍 JPEG 尾差，并能发现只在门洞内出现的局部移动", () => {
  const original = new Uint8Array(64 * 32 * 4).fill(125);
  const similar = original.map((x) => x + 2);
  assert.ok(samePanoramaPixels(original, similar, 64));
  for (let x = 32; x < 36; x++) similar[4 * (64 * 10 + x)] += 20;
  assert.equal(samePanoramaPixels(original, similar, 64), false);
});
test("只有来源和创建阶段均匹配的示例副本可以继承示例全景", async () => {
  const job = { stage_code: "sample_copy" };
  const ancestors = () => editAncestors("copy", async () => job);
  assert.deepEqual([...(await ancestors())], ["copy"]);
  job.result = { consistency: { source_kind: "authored_sample" } };
  assert.deepEqual([...(await ancestors())], ["copy", "sample"]);
  job.stage_code = "complete";
  assert.deepEqual([...(await ancestors())], ["copy"]);
});

test("相同房间编号只能从直接编辑的祖先版本沿用", async () => {
  const jobs = {
    c: { operation: "edit", parent_id: "b" },
    b: { operation: "edit", parent_id: "a" },
    a: { operation: "rebuild", parent_id: "other" },
  };
  assert.deepEqual(
    [...(await editAncestors("c", async (id) => jobs[id]))],
    ["c", "b", "a"],
  );
  jobs.a = { operation: "edit", parent_id: "b" };
  assert.equal((await editAncestors("c", async (id) => jobs[id])).size, 3);
});

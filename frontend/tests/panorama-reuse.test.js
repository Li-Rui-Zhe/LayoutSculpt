import test from "node:test";
import assert from "node:assert/strict";
import {
  editAncestors,
  samePanoramaPixels,
} from "../src/components/panoramaReuse.js";

test("全景比对容忍 JPEG 尾差，并能发现只在门洞内出现的局部移动", () => {
  const original = new Uint8Array(64 * 32 * 4).fill(125);
  const similar = original.map((x) => x + 2);
  assert.ok(samePanoramaPixels(original, similar, 64));
  for (let x = 32; x < 36; x++) similar[4 * (64 * 10 + x)] += 20;
  assert.equal(samePanoramaPixels(original, similar, 64), false);
});
test("相同房间编号只能从直接编辑的祖先版本沿用", async () => {
  const jobs = {
    c: { edited_of: "b" },
    b: { edited_of: "a" },
    a: { rebuild_of: "other" },
  };
  assert.deepEqual(
    [...(await editAncestors("c", async (id) => jobs[id]))],
    ["c", "b", "a"],
  );
  jobs.a.edited_of = "b";
  assert.equal((await editAncestors("c", async (id) => jobs[id])).size, 3);
});

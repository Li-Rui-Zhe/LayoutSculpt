import assert from "node:assert/strict";
import test from "node:test";
import {
  canRecoverOffline,
  EDIT_DRAFT_VERSION,
  readEditDraft,
} from "../src/editor/draftCache.js";

test("旧版编辑草稿不会覆盖当前项目，版本错误不能回退到离线副本", () => {
  for (const version of [undefined, 1, EDIT_DRAFT_VERSION + 1]) {
    const storage = { getItem: () => JSON.stringify({ version }) };
    assert.throws(() => readEditDraft(storage, "draft"), {
      code: "draftIncompatible",
    });
  }
  const saved = { version: EDIT_DRAFT_VERSION, document: { name: "卧室" } };
  assert.deepEqual(readEditDraft({ getItem: () => JSON.stringify(saved) }, "draft"), saved);
  assert.equal(readEditDraft({ getItem: () => null }, "draft"), null);
  for (const code of ["projectIncompatible", "draftIncompatible", "notFound"])
    assert.equal(canRecoverOffline({ code }), false);
  for (const code of ["offline", "timeout"])
    assert.equal(canRecoverOffline({ code }), true);
});

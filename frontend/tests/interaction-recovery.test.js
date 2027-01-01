import test from "node:test";
import assert from "node:assert/strict";
import { contextValue, readContext, writeContext } from "../src/hooks/urlContext.js";
import { readArtwork, writeArtwork } from "../src/diy/paintTools.js";
import { saveGenerationDraft } from "../src/hooks/generationDraft.js";
import { writeInteriorDraft } from "../src/hooks/interiorDraft.js";

test("户型和取景草稿被阻塞时及时报错，迟到的连接不能再写入旧内容", async (t) => {
  const original = globalThis.indexedDB;
  t.after(() => {
    globalThis.indexedDB = original;
  });
  let closed = 0;
  globalThis.indexedDB = {
    open() {
      const request = {
        result: {
          close() {
            closed++;
          },
          transaction() {
            assert.fail("不应启动过期的事务");
          },
        },
      };
      queueMicrotask(() => {
        request.onblocked();
        request.onsuccess();
      });
      return request;
    },
  };
  await assert.rejects(saveGenerationDraft({ name: "旧稿" }), /工作台/);
  await assert.rejects(writeInteriorDraft({ reference: {} }), /工作台/);
  assert.equal(closed, 2);
});

test("取景草稿写入同步抛错后释放连接并继续下一次保存", async (t) => {
  const original = globalThis.indexedDB;
  t.after(() => {
    globalThis.indexedDB = original;
  });
  let closed = 0;
  globalThis.indexedDB = {
    open() {
      const request = {
        result: {
          close() {
            closed++;
          },
          transaction() {
            const tx = {
              objectStore: () => ({
                put(value) {
                  if (!closed) throw new Error("DataCloneError");
                  queueMicrotask(() => tx.oncomplete());
                  return { result: value.prompt };
                },
              }),
            };
            return tx;
          },
        },
      };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  };
  const first = writeInteriorDraft({ reference: {} });
  const next = writeInteriorDraft({ reference: {}, prompt: "新稿" });
  await assert.rejects(first, /DataCloneError/);
  assert.equal(await next, "新稿");
  assert.equal(closed, 2);
});

test("最近更新排序可以写入并从 URL 恢复，无效值回退", () => {
  const originalLocation = globalThis.location,
    originalHistory = globalThis.history;
  globalThis.location = {
    href: "http://127.0.0.1:5173/?project=sample#library",
  };
  globalThis.history = {
    replaceState(_data, _title, url) {
      globalThis.location.href = String(url);
    },
  };
  try {
    writeContext({ librarySort: "recent", materialCategory: "floor" });
    assert.equal(readContext("librarySort", "source"), "recent");
    assert.equal(readContext("materialCategory"), "floor");
    assert.equal(new URL(location.href).hash, "#library");
    writeContext({ librarySort: "invalid" });
    assert.equal(readContext("librarySort", "source"), "source");
    writeContext({ q: "弧形沙发", family: "沙发", room: "主卧" });
    assert.equal(readContext("q"), "弧形沙发");
    assert.equal(readContext("family", "all"), "all");
    assert.equal(readContext("room"), "");
    assert.equal(contextValue("furnitureStyle", "原木风", "all"), "all");
    assert.equal(contextValue("libraryAsset", "file:ab12", null), "file:ab12");
  } finally {
    globalThis.location = originalLocation;
    globalThis.history = originalHistory;
  }
});

test("IndexedDB 被其他页面阻塞时明确拒绝，迟到的连接也会关闭", async () => {
  const original = globalThis.indexedDB;
  let request,
    closed = 0;
  globalThis.indexedDB = {
    open() {
      request = {};
      queueMicrotask(() => request.onblocked());
      return request;
    },
  };
  try {
    await assert.rejects(readArtwork("walls"), /其他页面占用/);
    request.result = {
      close() {
        closed++;
      },
    };
    request.onsuccess();
    assert.equal(closed, 1);
  } finally {
    globalThis.indexedDB = original;
  }
});

test("手绘事务被取消时结束等待并释放连接，不把失败当成空白草稿", async () => {
  const original = globalThis.indexedDB;
  let closed = 0;
  globalThis.indexedDB = {
    open() {
      const request = {
        result: {
          close() {
            closed++;
          },
          transaction() {
            const tx = {
              objectStore() {
                return {
                  get() {
                    return {};
                  },
                  put() {
                    return {};
                  },
                };
              },
            };
            queueMicrotask(() => tx.onabort());
            return tx;
          },
        },
      };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  };
  try {
    await assert.rejects(readArtwork("floor"), /读取被中断/);
    await assert.rejects(writeArtwork("floor", { image: "old" }), /保存被中断/);
    assert.equal(closed, 2);
  } finally {
    globalThis.indexedDB = original;
  }
});

test("新建方案离开页面时复用已打开的草稿库并立即提交，升级后重新连接", async (t) => {
  const { browserDraftStore } = await import("../src/hooks/browserDraftStore.js");
  const original = globalThis.indexedDB;
  t.after(() => {
    globalThis.indexedDB = original;
  });
  const events = [];
  let db;
  globalThis.indexedDB = {
    open() {
      events.push("open");
      db = {
        close: () => events.push("close"),
        transaction() {
          const tx = {
            objectStore: () => ({}),
            commit: () => events.push("commit"),
          };
          queueMicrotask(() => tx.oncomplete());
          return tx;
        },
      };
      const request = { result: db };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  };
  const store = browserDraftStore("drafts-test", { reuse: true });
  await store("readonly", () => ({}));
  const saved = store("readwrite", () => ({}));
  await Promise.resolve();
  assert.deepEqual(events, ["open", "commit"]);
  await saved;
  db.onversionchange();
  await store("readonly", () => ({}));
  assert.deepEqual(events, ["open", "commit", "close", "open"]);
});

import test from "node:test";
import assert from "node:assert/strict";
import { limitText, matchesTerms } from "../src/text.js";
import { nextDesignName, visibleTargets } from "../src/library/projectTargets.js";
import { batchFurniture } from "../src/editor/batch.js";

test("按后端码点限制保留完整字符，包括生僻字、组合重音和 emoji", () => {
  assert.equal(limitText("甲𠮷🪑乙", 3), "甲𠮷🪑");
  assert.equal(limitText("Cafe\u0301", 4), "Caf");
  assert.equal(limitText("A👩‍💻B", 3), "A");
  assert.equal(limitText("A👩‍💻B", 4), "A👩‍💻");
  const version = nextDesignName("𠮷".repeat(120), 2);
  assert.equal(Array.from(version).length, 120);
  assert.ok(version.endsWith(" · V2"));
  const document = {
    layout: {
      rooms: [
        {
          id: "r",
          polygon: [
            { x: 0, y: 0 },
            { x: 5, y: 0 },
            { x: 5, y: 5 },
            { x: 0, y: 5 },
          ],
        },
      ],
    },
    furniture: {
      items: [
        {
          name: "𠮷".repeat(60),
          room_id: "r",
          kind: "table",
          x: 2,
          y: 2,
          width: 1,
          depth: 1,
          rotation: 0,
        },
      ],
    },
  };
  const copy = batchFurniture(document, [0], "copy").furniture.items[1];
  assert.ok(Array.from(copy.name).length <= 60);
  assert.ok(copy.name.startsWith("𠮷".repeat(55)));
  assert.equal(
    new TextDecoder().decode(new TextEncoder().encode(copy.name)),
    copy.name,
  );
});

test("中英混排搜索匹配全角字符和组合重音，保留原始名称和标识", () => {
  const name = "卧室 Ａ１ · Cafe\u0301";
  assert.equal(matchesTerms("café　A1", [name]), true);
  const group = { id: "r", name, versions: [{ id: "v", name }] };
  const [result] = visibleTargets([group], { query: "a1 · Café" });
  assert.equal(result.name, name);
  assert.equal(result.versions[0], group.versions[0]);
});

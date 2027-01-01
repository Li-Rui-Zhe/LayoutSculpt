import test from "node:test";
import assert from "node:assert/strict";
import {
  languageCodes,
  defaultLanguage,
  nextLanguage,
  languageQuery,
} from "../src/i18n/languages.js";
import { messages } from "../src/i18n/index.js";
import {
  modelProvider,
  providerOptions,
  readableModelId,
  savedModelId,
} from "../src/settings/connectionState.js";
import { editorSelection } from "../src/editor/editorSelection.js";

test("every registered language is reachable and supplies all message keys", () => {
  let current = defaultLanguage;
  const seen = new Set();
  for (const code of languageCodes) {
    seen.add(current);
    current = nextLanguage(current);
    assert.equal(
      languageQuery(code),
      code === defaultLanguage ? "" : "?lang=" + code,
    );
    for (const [group, entries] of Object.entries(messages)) {
      for (const [key, pair] of Object.entries(entries)) {
        assert.equal(typeof pair[code], "string", [group, key, code].join("."));
      }
    }
  }
  assert.deepEqual(seen, new Set(languageCodes));
  assert.equal(current, defaultLanguage);
});

test("model namespaces round trip independently of provider ordering", () => {
  for (const [id] of providerOptions) {
    const model = savedModelId({ [id]: { default_model: "fixture" } }, id);
    assert.equal(modelProvider(model), id);
    assert.equal(readableModelId(model), "fixture");
  }
  assert.equal(modelProvider("unknown::fixture"), "");
});

test("review mode rejects furniture picking and regular mode selects the whole group", () => {
  const selections = [];
  const options = {
    document: {
      furniture: { items: [{ edit_group: "one" }, {}, { edit_group: "one" }] },
    },
    setQuery: () => {},
    setMulti: (indices) => selections.push(indices),
    select: (...args) => selections.push(args),
  };
  const pick = { type: "furniture", index: 2 };
  editorSelection(options, { ...options, reviewing: true }).selectFromCanvas(
    pick,
  );
  assert.deepEqual(selections, []);
  editorSelection(options, options).selectFromCanvas(pick);
  assert.deepEqual(selections, [
    [0, 2],
    ["furniture", 2],
  ]);
});

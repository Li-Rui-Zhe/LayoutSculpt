import test from "node:test";
import assert from "node:assert/strict";
import {
  chooseEffort,
  chooseModel,
  selectableModel,
} from "../src/hooks/modelSelection.js";

test("stale saved model and unusable default fall back to an image model", () => {
  const catalog = {
    default_model: "blocked",
    items: [
      { id: "text", supports_image: false },
      { id: "blocked", available: false },
      { id: "vision", supports_image: true },
    ],
  };
  assert.equal(chooseModel(catalog, "blocked"), "vision");
  assert.equal(chooseModel(catalog, "gone"), "vision");
  assert.equal(selectableModel(catalog.items[0]), false);
  assert.equal(chooseModel({ items: [] }, "gone"), "");
});

test("selectable local provider and saved preference are preserved", () => {
  const catalog = {
    default_model: "vision",
    items: [
      { id: "vision", supports_image: true },
      { id: "custom", supports_image: null },
    ],
  };
  assert.equal(chooseModel(catalog, "custom"), "custom");
});

test("generation prefers medium and respects a supported saved effort", () => {
  const model = { efforts: ["low", "medium", "high"], default_effort: "low" };
  assert.equal(chooseEffort(model, "", "medium").effort, "medium");
  assert.equal(chooseEffort(model, "ultra", "medium").effort, "medium");
  const saved = chooseEffort(model, "low", "medium");
  assert.equal(saved.effort, "low");
  assert.equal(saved.defaultEffort, "medium");
  assert.equal(chooseEffort(model, "").effort, "low");
});

test("unsupported effort falls back to a valid model or service default", () => {
  const model = { efforts: ["low", "high"], default_effort: "high" };
  assert.equal(chooseEffort(model, "medium", "medium").effort, "high");
  assert.equal(chooseEffort({ efforts: ["low"] }, "", "medium").effort, "");
  assert.equal(chooseEffort(undefined, "low", "medium").effort, "");
});

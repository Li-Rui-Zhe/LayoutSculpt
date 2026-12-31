import test from "node:test";
import assert from "node:assert/strict";
import catalog from "../../assets/furniture/catalog.json" with { type: "json" };
import {
  furnitureUseLabels,
  whiteFurnitureCatalog,
} from "../../shared/white-model/templates.js";
import { changeLanguage } from "../src/i18n/index.js";
import { furnitureName } from "../src/library/furnitureName.js";
import { furnitureLabel } from "../src/library/catalogLabels.js";
import {
  basicFurnitureKinds,
  furnitureTemplate,
} from "../src/editor/furnitureDefaults.js";
import {
  duplicateFurnitureNames,
  labelFor,
} from "../src/editor/editorObjects.js";
import { searchEntries } from "../src/editor/geometry.js";
import { previewKey } from "../src/editor/previewIdentity.js";
import { panoramaFurnitureInfo } from "../src/viewer/panoramaSemantics.js";
import { versionChanges } from "../src/components/versionDiff.js";

test("每款内置家具、基础类型、白模及用途的自动名称都来自双语目录", () => {
  const automatic = { auto_name: true, name: "AI 自行起的名字" };
  for (const entry of catalog.items) {
    const asset_id = "snapshot:" + entry.sha256;
    const item = {
      ...automatic,
      kind: entry.furniture_kind || entry.kind,
      asset_id,
      panorama_asset: { snapshot: asset_id, catalog_kind: entry.kind },
    };
    const asset = { ...entry, source: "builtin", catalog_kind: entry.kind };
    for (const lang of ["zh", "en"])
      assert.equal(furnitureName(item, lang), furnitureLabel(asset, lang).name);
  }
  for (const kind of basicFurnitureKinds) {
    const item = furnitureTemplate(kind);
    assert.equal(item.auto_name, true);
    assert.match(furnitureName(item, "zh"), /\p{Script=Han}/u);
    assert.match(furnitureName(item, "en"), /^[a-z]/i);
  }
  for (const [key, template] of Object.entries(whiteFurnitureCatalog)) {
    const item = { ...automatic, kind: template.kind, white_template: key };
    assert.equal(furnitureName(item, "zh"), template.label.zh);
    assert.doesNotMatch(furnitureName(item, "en"), /\p{Script=Han}/u);
    for (const [use_id, label] of Object.entries(template.uses || {})) {
      const placed = { ...item, use_id };
      assert.equal(furnitureUseLabels.get(use_id), label);
      assert.equal(furnitureName(placed, "zh"), label.zh);
      assert.equal(furnitureName(placed, "en"), label.en);
    }
  }
});

test("切换语言刷新重名和搜索结果，手动同名不翻译，漫游用途与预览保持稳定", async () => {
  const item = {
    ...furnitureTemplate("sofa"),
    name: "沙发床",
    use_id: "sofa_sleeper",
    white_template: "sofa",
  };
  const renamed = { ...item, auto_name: false };
  const items = [item, renamed];
  const original = structuredClone(items);
  const info = panoramaFurnitureInfo({}, item);
  assert.equal(
    labelFor(item, "furniture", 0, duplicateFurnitureNames(items)),
    "沙发床 · #1",
  );
  await changeLanguage("en");
  try {
    assert.equal(duplicateFurnitureNames(items).size, 0);
    assert.equal(furnitureName(item), "Sofa bed");
    assert.equal(furnitureName(renamed), "沙发床");
    const view = panoramaFurnitureInfo({ furniture_name: "沙发床" }, item);
    assert.equal(view.label, "Sofa bed");
    assert.equal(view.guideLabel, info.guideLabel);
    const entries = [{ type: "furniture", index: 0, object: item }];
    for (const query of ["沙发床", "Sofa bed"])
      assert.equal(searchEntries(entries, query).length, 1);
    assert.equal(previewKey(renamed), previewKey(item));
    const changes = versionChanges(
      { furniture: [item] },
      { furniture: [renamed] },
    );
    assert.equal(changes.length, 1);
    assert.equal(changes[0].name, renamed.name);
    assert.deepEqual(items, original);
  } finally {
    await changeLanguage("zh");
  }
});

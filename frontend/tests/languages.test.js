import { eventAgent, eventMessage, scaleNote } from "../src/i18n/jobEvents.js";
import statuses from "../../shared/job-statuses.json" with { type: "json" };
import { processing, terminal } from "../src/api.js";
import { parsers } from "prettier/plugins/babel";
import { displayApiError } from "../src/apiErrors.js";
import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import {
  changeLanguage,
  i18n,
  messages,
} from "../src/i18n/index.js";
import {
  deliveryNotice,
  furnitureNeedLabel,
  jobStageCode,
  jobStageLabel,
} from "../src/jobStages.js";
import { editAncestors } from "../src/components/panoramaReuse.js";
import { versionChanges } from "../src/components/versionDiff.js";
import {
  formSignature,
  operationKey,
  finishOperation,
} from "../src/hooks/operationKeys.js";

import { matchesCatalog } from "../src/library/catalogFilters.js";
import {
  facetLabel,
  furnitureLabel,
} from "../src/library/catalogLabels.js";
import {
  architectureLabel,
  filterArchitecture,
} from "../src/library/architectureLabels.js";
import { architectureItems } from "../src/library/architectureCatalog.js";
import { matchesMaterial, materialLabel } from "../src/materials/labels.js";
import catalog from "../../assets/furniture/catalog.json" with { type: "json" };
import materials from "../../assets/materials/catalog.json" with { type: "json" };
import furnitureMaterials from "../../assets/materials/furniture.json" with { type: "json" };
import materialFacets from "../../shared/material-facets.json" with { type: "json" };
import furnitureTags from "../../shared/furniture-tags.json" with { type: "json" };
import templates from "../../assets/white-model/furniture.json" with { type: "json" };
import lights from "../src/library/lightingCatalog.json" with { type: "json" };
import englishLights from "../src/library/lights.en.json" with { type: "json" };
import projectLabels from "../../shared/project-labels.json" with { type: "json" };
import report from "../../shared/report.json" with { type: "json" };

const visibleProps = new Set([
  "title",
  "aria-label",
  "aria-description",
  "aria-valuetext",
  "placeholder",
  "alt",
]);
const units = new Set(["m", "cm", "lm", "K", "MB", "MiB", "V", "GLB", "DIY"]);
const fixedLabels = {
  "editor/WallElevation.jsx": ["A", "B"],
  "App.jsx": ["造个家", "LayoutSculpt"],
  "i18n/LanguageSwitch.jsx": ["中文", "EN"],
  "components/ModelFields.jsx": ["DeepSeek API"],
  "settings/AiConnections.jsx": ["DeepSeek API Key"],
  "settings/LayoutLensPanel.jsx": ["LayoutLens", "LayoutLens.onnx"],
};

function parseSource(code, path = "") {
  const parser = /\.(?:[cm]?ts|tsx)$/.test(path) ? parsers["babel-ts"] : parsers.babel;
  return parser.parse(code).program;
}

function untranslatedText(code, path) {
  const findings = [];
  function visible(node) {
    if (!node) return;
    if (node.type === "JSXExpressionContainer") return visible(node.expression);
    if (node.type === "ConditionalExpression") {
      visible(node.consequent);
      visible(node.alternate);
    }
    if (node.type === "LogicalExpression") visible(node.right);
    if (node.type === "TemplateLiteral") node.quasis.forEach(visible);
    if (!["JSXText", "StringLiteral", "TemplateElement"].includes(node.type))
      return;
    const value = (node.value.cooked ?? node.value)
      .replace(/[·()]/g, "")
      .trim();
    if (
      !/[a-z\p{Script=Han}]/iu.test(value) ||
      units.has(value) ||
      fixedLabels[path]?.includes(value)
    )
      return;
    findings.push(path + ":" + node.loc.start.line + " " + value);
  }
  function visit(node) {
    if (!node || typeof node !== "object") return;
    if (node.type === "JSXAttribute" && visibleProps.has(node.name.name))
      visible(node.value);
    if (node.type === "JSXElement" || node.type === "JSXFragment")
      node.children.forEach(visible);
    for (const child of Object.values(node)) visit(child);
  }
  visit(parseSource(code, path));
  return findings;
}

function labelChecks(code, file) {
  const findings = [];
  const han = /\p{Script=Han}/u;
  const literal = (node) =>
    (node?.type === "StringLiteral" && han.test(node.value)) ||
    (node?.type === "TemplateLiteral" &&
      node.quasis.some((part) => han.test(part.value.cooked)));
  const translated = (node) =>
    node?.callee?.name === "t" || node?.callee?.property?.name === "t";
  const displayText = (node) => literal(node) || translated(node);
  const identifier =
    /^(?:id|kind|category|family|asset_family|variant|style|finish|role|status|method|code|type|mode|white_template|placement_surface|\w+_(?:id|kind|mode|code))$/;
  function checkValue(node) {
    if (node?.type === "JSXExpressionContainer") checkValue(node.expression);
    if (node?.type === "ConditionalExpression") {
      checkValue(node.consequent);
      checkValue(node.alternate);
    }
    if (node?.type === "TSAsExpression" || node?.type === "TSSatisfiesExpression")
      checkValue(node.expression);
    if (displayText(node))
      findings.push(code.slice(node.start, node.end));
  }
  function visit(node) {
    if (!node || typeof node !== "object") return;
    if (
      node.type === "ObjectProperty" &&
      identifier.test(node.key.name ?? node.key.value)
    )
      checkValue(node.value);
    if (node.type === "JSXAttribute" && identifier.test(node.name.name))
      checkValue(node.value);
    if (node.type === "SwitchCase") checkValue(node.test);
    if (node.type === "Identifier" && han.test(node.name)) findings.push(node.name);
    if (node.type === "ObjectProperty" && literal(node.key))
      findings.push(code.slice(node.key.start, node.key.end));
    if (node.type === "AssignmentExpression" || node.type === "VariableDeclarator") {
      const target = node.left ?? node.id;
      if (identifier.test(target.property?.name ?? target.property?.value ?? target.name))
        checkValue(node.right ?? node.init);
    }
    if (
      node.type === "RegExpLiteral" &&
      han.test(node.pattern)
    )
      findings.push(node.pattern);
    if (
      node.type === "BinaryExpression" &&
      ["==", "!=", "===", "!=="].includes(node.operator) &&
      (displayText(node.left) || displayText(node.right))
    )
      findings.push(code.slice(node.start, node.end));
    if (
      ["CallExpression", "OptionalCallExpression"].includes(node.type) &&
      ["includes", "startsWith", "endsWith", "indexOf", "has", "get", "match", "search"].includes(
        node.callee.property?.name,
      )
    ) {
      const arg = node.arguments[0];
      if (displayText(arg) || node.callee.object.elements?.some(displayText))
        findings.push(code.slice(node.start, node.end));
    }
    for (const child of Object.values(node)) visit(child);
  }
  visit(parseSource(code, file));
  return findings;
}

test("前端、共享逻辑和工具脚本使用语言无关的标识", () => {
  const sample =
    'const item = { kind: ok ? "床" : "sofa" }; item.kind === "沙发";';
  assert.equal(labelChecks(sample).length, 2);
  assert.equal(
    labelChecks('const id = `墙_${n}`; item.wall_id = "隔墙"; item.name = "客厅";').length,
    2,
  );
  assert.equal(labelChecks(
    'const kind: string = "床" as const; item?.type === t("room.bed"); labels.has("床");',
    "Fixture.ts",
  ).length, 3);
  for (const directory of ["../src/", "../../shared/", "../../scripts/", "../../tools/"]) {
    const root = new URL(directory, import.meta.url);
    for (const path of readdirSync(root, { recursive: true })) {
      const file = path.replaceAll("\\", "/");
      if (file.endsWith(".css")) {
        const css = readFileSync(new URL(file, root), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
        assert.doesNotMatch(css, /\[\s*(?:aria-label|title|placeholder|alt)\s*[*^$|~]?=/i, file);
        continue;
      }
      if (!/\.(?:[cm]?[jt]s|[jt]sx)$/.test(file)) continue;
      if (directory === "../../scripts/" && file.startsWith("review/")) continue;
      const code = readFileSync(new URL(file, root), "utf8");
      assert.deepEqual(labelChecks(code, file), [], file);
    }
  }
});

test("漏译检查覆盖界面文本、辅助标签与条件提示，忽略业务参数", () => {
  const source =
    '<button value="persisted" title="移除" aria-label={"Remove"}>{busy ? "Saving" : t("actions.save")}保存</button>';
  assert.equal(untranslatedText(source, "Fixture.jsx").length, 4);
});

test("切换语言后重新渲染进度，保留房名和原始错误", () => {
  const status = {
    localKey: "tours.preparingRoom",
    values: { room: "卧室 B", current: 2, total: 4 },
  };
  const english = i18n.getFixedT("en");
  const chinese = i18n.getFixedT("zh");
  assert.match(displayApiError(status, english), /卧室 B/);
  assert.notEqual(
    displayApiError(status, english),
    displayApiError(status, chinese),
  );
  assert.equal(displayApiError("原始错误 B", english), "原始错误 B");
});

test("任务状态不重复，处理、审核、结束均有双语显示", () => {
  const all = Object.values(statuses).flat();
  assert.equal(new Set(all).size, all.length);
  for (const status of all) {
    assert.ok(messages.tasks[status]?.en && messages.tasks[status]?.zh);
    assert.equal(
      terminal(status),
      ["succeeded", "failed", "cancelled"].includes(status),
    );
    assert.equal(processing(status), ["queued", "running"].includes(status));
  }
});

test("所有词条均有中英对照，插值变量与静态引用一致", () => {
  const variables = (value) => (value.match(/{{\w+}}/g) || []).sort();
  for (const [section, entries] of Object.entries({
    ...messages,
    report,
    projectLabels,
    furnitureTags,
    materialFacets,
  })) {
    for (const [key, pair] of Object.entries(entries)) {
      const id = section + "." + key;
      assert.deepEqual(Object.keys(pair).sort(), ["en", "zh"], id);
      assert.ok(pair.zh.trim() && pair.en.trim(), id);
      assert.deepEqual(variables(pair.zh), variables(pair.en), id);
      assert.doesNotMatch(pair.en, /\p{Script=Han}/u, id);
      assert.match(key, /^[a-z][a-zA-Z0-9_]*$/, id);
    }
  }
  const root = new URL("../src/", import.meta.url);
  for (const path of readdirSync(root, { recursive: true })) {
    if (!/\.[jt]sx?$/.test(path)) continue;
    const code = readFileSync(new URL(path, root), "utf8");
    if (/\.[jt]sx$/.test(path))
      assert.deepEqual(untranslatedText(code, path.replaceAll("\\", "/")), []);
    for (const [, id] of code.matchAll(
      /(?:\b(?:t|localError|ConnectionGuardError)\(\s*|\blocalKey:\s*)["']([\w]+\.[\w]+)["']/g,
    ))
      assert.ok(i18n.exists(id), path + " " + id);
  }
});

test("帮助中的操作名与编辑器按钮一致", () => {
  for (const language of ["zh", "en"]) {
    const t = i18n.getFixedT(language);
    for (const key of ["live.generateLatest3DVersion", "live.view3DResult"]) {
      assert.ok(t("help.update").includes(t(key)), language + " " + key);
    }
  }
});

test("禁用存储仍能切换语言", async (context) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  context.after(async () => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
    await i18n.changeLanguage("zh");
  });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get() {
      throw new Error("Storage disabled");
    },
  });
  await changeLanguage("en");
  assert.equal(i18n.t("tasks.versions", { count: 1 }), "1 version");
  assert.equal(i18n.t("tasks.versions", { count: 2 }), "2 versions");
  await changeLanguage("zh");
  assert.equal(i18n.t("tasks.versions", { count: 1 }), "1 个版本");
});

test("家具缺项按类型切换语言，原文不参与识别", () => {
  const english = i18n.getFixedT("en");
  const chinese = i18n.getFixedT("zh");
  for (const [code, labels] of Object.entries(messages.need)) {
    const gap = { need_code: code, need: "旧名称" };
    assert.equal(furnitureNeedLabel(gap, chinese), labels.zh);
    assert.equal(furnitureNeedLabel(gap, english), labels.en);
    assert.equal(furnitureNeedLabel({ need: labels.zh }, english), labels.zh);
  }
  assert.equal(
    furnitureNeedLabel({ need: "Custom chair" }, english),
    "Custom chair",
  );
});

test("家具交付提示保留用户的房间名，按缺项编号显示对应语言", () => {
  const result = {
    delivery_notice_code: "furnishingGaps",
    quality: {
      functional_gaps: [{ room_name: "小林 Loft", need_code: "bed" }],
    },
  };
  const render = (lang) => deliveryNotice(result, i18n.getFixedT(lang), lang);
  assert.match(render("zh"), /小林 Loft的床尚未完成/);
  assert.match(render("en"), /小林 Loft · Bed/);
});

test("阶段码独立于语言，未知阶段保留原始显示", async () => {
  const seen = new Set();
  const english = i18n.getFixedT("en");
  for (const [code, labels] of Object.entries(messages.stage)) {
    assert.ok(!seen.has(labels.zh), labels.zh);
    seen.add(labels.zh);
    const legacy = { stage: labels.zh };
    assert.equal(jobStageCode(legacy), undefined);
    assert.equal(jobStageLabel(legacy, english), labels.zh);
  }
  const job = { stage: "生成完成", stage_code: "build_model" };
  assert.equal(jobStageLabel(job, english), "Building the 3D model");
  assert.equal(jobStageLabel({ stage: "旧任务" }, english), "旧任务");
  assert.equal(
    jobStageLabel({ ...job, stage_code: "future" }, english),
    "生成完成",
  );
  job.stage_code = "sample_copy";
  job.result = { consistency: { source_kind: "authored_sample" } };
  assert.deepEqual(
    [...(await editAncestors("copy", async () => job))],
    ["copy", "sample"],
  );
});

test("切换不改变表单签名及幂等键", async () => {
  const form = new FormData();
  form.set("name", "客厅 · Living Room");
  form.set("file", new File(["fixture"], "户型图.png"));
  form.set("review_mode", "manual");
  const key = operationKey("create", await formSignature(form));
  try {
    await i18n.changeLanguage("en");
    assert.equal(operationKey("create", await formSignature(form)), key);
  } finally {
    await i18n.changeLanguage("zh");
    finishOperation("create");
  }
});

test("切换语言只改变版本对比的显示文案，增删改仍属于同一类别", async (context) => {
  const original = i18n.language;
  context.after(() => i18n.changeLanguage(original));
  const before = { walls: [{ id: "a", height: 2 }, { id: "b" }] };
  const after = { walls: [{ id: "a", height: 3 }, { id: "c" }] };
  for (const language of ["zh", "en", "zh"]) {
    await i18n.changeLanguage(language);
    const changes = versionChanges(before, after);
    assert.deepEqual(
      changes.map((item) => item.categoryId),
      ["walls", "walls", "walls"],
    );
    assert.equal(changes[0].category, language === "zh" ? "墙体" : "Walls");
    assert.deepEqual(changes[0].fields, [i18n.t("furnishing.height")]);
  }
});

test("内置目录的英文标签完整，双语检索命中同一资产", () => {
  const english = (value) => {
    assert.ok(value?.trim());
    assert.doesNotMatch(value, /\p{Script=Han}/u);
  };
  for (const code in furnitureTags)
    assert.ok(!Object.hasOwn(messages.facets, code), code);
  for (const entry of catalog.items) {
    const item = { ...entry, source: "builtin", catalog_kind: entry.kind };
    const label = furnitureLabel(item, "en");
    for (const code of [item.variant, ...item.tags]) {
      assert.match(code, /^[a-z][a-zA-Z0-9_]*$/);
      const pair = furnitureTags[code] ?? messages.facets[code];
      assert.ok(pair, code);
      for (const language of ["zh", "en"]) {
        assert.equal(facetLabel(code, language), pair[language]);
        assert.ok(matchesCatalog(item, { query: pair[language] }), code);
      }
    }
    for (const field of [
      "name",
      "variant",
      "family",
      "category",
      "description",
    ])
      english(label[field]);
    for (const facet of [
      ...entry.rooms,
      entry.style,
      entry.category,
      entry.family,
    ]) {
      english(facetLabel(facet, "en"));
      assert.match(facet, /^[a-z][a-zA-Z0-9]+$/);
      const chinese = facetLabel(facet, "zh");
      assert.match(chinese, /\p{Script=Han}/u);
      assert.equal(facetLabel(chinese, "en"), chinese);
      assert.ok(matchesCatalog(item, { query: chinese }));
    }
    assert.ok(
      matchesCatalog(item, {
        category: item.category,
        family: item.family,
        style: item.style,
      }),
    );
    const chinese = furnitureLabel(item, "zh");
    assert.equal(chinese.name, entry.name);
    assert.equal(chinese.family, facetLabel(item.family, "zh"));
    assert.equal(chinese.category, facetLabel(item.category, "zh"));
    assert.ok(
      matchesCatalog(item, { query: label.name.toUpperCase() }),
      entry.kind,
    );
    assert.ok(matchesCatalog(item, { query: entry.name }), entry.kind);
  }
  for (const item of [...materials.items, ...furnitureMaterials]) {
    const label = materialLabel(item, "en");
    for (const code of ["family", "finish"]) {
      const pair = materialFacets[item[code]];
      assert.ok(pair, item.id + " " + item[code]);
      for (const language of ["zh", "en"]) {
        assert.equal(materialLabel(item, language)[code], pair[language]);
        assert.ok(matchesMaterial(item, pair[language]));
      }
    }
    for (const key of ["name", "sub", "family", "usage", "finish"]) {
      if (item[key]) english(label[key]);
    }
    assert.ok(matchesMaterial(item, label.name.toUpperCase()));
    assert.ok(matchesMaterial(item, item.name));
  }
  for (const entry of Object.values(templates)) {
    for (const label of [entry.label, ...Object.values(entry.uses || {})]) {
      english(label.en);
      assert.match(label.zh, /\p{Script=Han}/u);
    }
  }
  for (const light of lights) {
    english(englishLights[light.kind].name);
    english(englishLights[light.kind].description);
  }
  for (const item of architectureItems) {
    assert.match(item.category, /^[a-z]+$/);
    assert.ok(i18n.exists("architecture." + item.category));
    const label = architectureLabel(item, "en");
    for (const key of ["name", "sub", "description"]) english(label[key]);
    assert.ok(filterArchitecture(label.name, item.category).includes(item));
  }
  assert.deepEqual(
    filterArchitecture("wide passage", "all").map((item) => item.id),
    ["wide_passage"],
  );
});

test("自定义材质按配方切换标签，用户命名和材质参数保持原值", () => {
  const item = {
    id: "texture:1234",
    name: "我的墙面",
    family: "custom_texture",
    finish: "matte",
  };
  assert.equal(materialLabel(item, "en").usage, "Walls and floors");
  item.family = "diy_wall";
  item.recipe = { origin: "ai", category: "walls", repeat: 2, rotation: 90 };
  assert.equal(materialLabel(item, "zh").sub, "AI 材质 · 2 倍纹理 · 90°");
  const en = materialLabel(item, "en");
  assert.equal(en.sub, "AI texture · 2× repeat · 90°");
  assert.equal(en.name, item.name);
  assert.equal(en.usage, "Wall finish");
  assert.ok(matchesMaterial(item, "哑光"));
  assert.ok(matchesMaterial(item, "matte"));
  assert.equal(item.finish, "matte");
});

test("同名自定义家具和材质保留用户输入，搜索不套用内置名称", () => {
  for (const source of ["imported", "generated", "diy"]) {
    const item = {
      source,
      name: "双电机升降办公桌",
      catalog_kind: "desk_standing",
    };
    assert.equal(furnitureLabel(item, "en"), item);
    assert.equal(matchesCatalog(item, { query: "standing desk" }), false);
    assert.equal(matchesCatalog(item, { query: "升降办公桌" }), true);
  }
  const custom = { id: "texture:1234", name: "浅橡木饰面" };
  assert.equal(materialLabel(custom, "en"), custom);
  assert.equal(matchesMaterial(custom, "oak veneer"), false);
});

test("任务进度和角色按标识切换语言，历史文本和自定义消息可读", () => {
  const event = {
    code: "events.wallSegments",
    params: { count: 7 },
    message: "Changed wording",
    agent_code: "sourceAgent",
    agent: "Changed label",
  };
  const en = i18n.getFixedT("en");
  const zh = i18n.getFixedT("zh");
  assert.match(eventMessage(event, zh), /7 段本地墙线/);
  assert.match(eventMessage(event, en), /wall segments detected: 7/);
  assert.equal(eventAgent(event, en), "Source alignment");
  assert.equal(eventAgent(event, zh), "原图定位");
  assert.equal(eventMessage({ message: "任务已取消" }, en), "任务已取消");
  assert.equal(eventMessage({ message: "My study" }, zh), "My study");
  const note = { message: "构建三维模型", stage: "构建三维模型", stage_code: "build_model" };
  assert.equal(eventMessage(note, en), note.message);
  assert.equal(
    eventMessage({ stage_code: note.stage_code }, en),
    "Building the 3D model",
  );
  const result = { scale_basis: { method: "median_read_dimensions", anchor_count: 12 } };
  assert.equal(scaleNote(result, en), en("events.estimatedScale", { count: 12 }));
  assert.equal(scaleNote({ scale_note: "My note" }, en), "My note");
});

test("复核的重试、保留原因及数量在切换语言后按标识重新显示", () => {
  for (const language of ["zh", "en"]) {
    const t = i18n.getFixedT(language);
    for (const code of ["reviewCorrecting", "reviewKept"]) {
      const event = { code: "events." + code, message: "fallback" };
      for (const [reason, hint] of Object.entries(messages.reviewHints)) {
        const rendered = eventMessage({
          ...event,
          params: { hint: reason, count: reason === "warnings_overflow" ? 0 : undefined },
        }, t);
        const expected = hint[language].replace("{{count}}", "0");
        assert.equal(rendered, messages.events[code][language].replace("{{hint}}", expected));
        assert.doesNotMatch(rendered, /{{/);
      }
      assert.equal(eventMessage({ ...event, params: { hint: "unknown" } }, t), "fallback");
    }
    for (const code of ["reviewTimeout", "reviewIncomplete"]) {
      assert.equal(eventMessage({ code: "events." + code }, t), messages.events[code][language]);
    }
  }
});

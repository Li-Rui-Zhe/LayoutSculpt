import test from "node:test";
import assert from "node:assert/strict";
import {
  mergeJobs,
  projectGroups,
  taskMode,
  usesWhiteModel,
} from "../src/projects.js";
import {
  generationDraftContent,
  hasGenerationDraft,
} from "../src/hooks/generationDraftContent.js";
import {
  sourcePixel,
  validSourceAlignment,
} from "../src/editor/sourceAlignment.js";

test("米制墙线按统一比例回到原图坐标，不按房间各自拉伸", () => {
  const frame = {
    image_width: 200,
    image_height: 150,
    origin_px: [20, 10],
    meters_per_pixel: 0.05,
  };
  assert.deepEqual(sourcePixel({ x: 8, y: 6 }, frame), { x: 180, y: 130 });
  assert.deepEqual(sourcePixel({ x: 0, y: 0 }, frame), { x: 20, y: 10 });
  for (const scale of [0, -1, Infinity, NaN])
    assert.equal(
      validSourceAlignment({ ...frame, meters_per_pixel: scale }),
      false,
    );
  assert.equal(sourcePixel({ x: NaN, y: 1 }, frame), null);
  assert.equal(
    validSourceAlignment({ ...frame, audit_outline: ["corrupt"] }),
    false,
  );
  assert.equal(validSourceAlignment({ ...frame, findings: [null] }), false);
});

test("旧识别档位不再单独产生草稿，重新识别仍保留在原方案的版本列表", () => {
  assert.equal(hasGenerationDraft({ recognitionMode: "fast" }), false);
  assert.equal(
    generationDraftContent({ recognitionMode: "fast" }).recognitionMode,
    undefined,
  );
  const groups = projectGroups([
    { id: "a", name: "原方案", created_at: "2026-10-28T00:00:00Z" },
    {
      id: "b",
      name: "重识别",
      created_at: "2026-10-28T00:01:00Z",
      operation: "reidentify", parent_id: "a",
    },
    {
      id: "c",
      name: "恢复结构",
      created_at: "2026-10-28T00:02:00Z",
      operation: "recover", parent_id: "b",
    },
  ]);
  assert.equal(groups.length, 1);
  assert.deepEqual(
    groups[0].versions.map((job) => job.projectId),
    ["a", "a", "a"],
  );
});

test("任务入口只使用明确的创建类型", () => {
  const job = {
    options: { furniture_mode: "library" },
    result: { furniture: { mode: "basic" } },
  };
  assert.equal(taskMode(job), "unknown");
  assert.equal(taskMode({ options: job.options }), "unknown");
  assert.equal(taskMode({}), "unknown");
  assert.equal(taskMode({ options: { furniture_mode: "other" } }), "unknown");
  assert.equal(
    taskMode({ ...job, options: { creation_mode: "model" } }),
    "model",
  );
  assert.equal(
    usesWhiteModel({
      options: { creation_mode: "roam", furniture_mode: "other" },
    }),
    false,
  );
});

test("区分自主 3D 的基础几何和实际生成的家具库模型", () => {
  const basic = { furniture_mode: "basic" };
  const roam = { creation_mode: "roam" };
  assert.equal(usesWhiteModel({ options: basic }), false);
  assert.equal(usesWhiteModel({ options: roam }), true);
  assert.equal(
    usesWhiteModel({ options: { ...basic, creation_mode: "model" } }),
    false,
  );
  assert.equal(
    usesWhiteModel({
      options: { ...roam, ...basic },
      result: { furniture: { mode: "library" } },
    }),
    false,
  );
});

test("同一毫秒的旧任务列表晚到时，保留更新的详情", () => {
  const job = {
    id: "a",
    status: "running",
    updated_at: "2026-12-13T01:00:02.123241+00:00",
  };
  const done = {
    ...job,
    status: "succeeded",
    updated_at: "2026-12-13T01:00:02.123899+00:00",
  };
  const latest = mergeJobs([job], [done]);
  assert.equal(latest[0].status, "succeeded");
  assert.equal(mergeJobs(latest, [job]), latest);
});

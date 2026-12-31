// 隔离 API 写入，检查新建示例、拒绝回退及设计偏好恢复。
import { expect } from "@playwright/test";
import { developmentUrl, launchReviewBrowser } from "./browser.mjs";
import { mkdir, writeFile } from "node:fs/promises";

const base = await developmentUrl(process.env.STUDIO_BASE_URL);
const output = "data/visual-review/input-guidance";
await mkdir(output, { recursive: true });
const id = "bbbb0000000000000000000000000001";
const job = {
  id,
  name: "换图保留偏好验收",
  status: "failed",
  stage: "请更换户型图",
  progress: 12,
  created_at: "2026-10-28T12:00:00Z",
  updated_at: "2026-10-28T12:00:00Z",
  options: {
    style: "custom",
    style_description: "温暖的复古风",
    notes: "保留书房，需要儿童活动区",
    collaboration: false,
    review_mode: "preview",
    furniture_mode: "library",
    model: "test-model",
    effort: "medium",
  },
  source_url: "/sample-floorplan.png",
  error: "这张图片的主要墙线过于模糊，无法可靠识别，请更换清晰原图。",
  result: {
    input_check: {
      status: "rejected",
      reason: "severe_blur",
      evidence: "右侧房间墙线无法分辨",
    },
    failure: { code: "input_image_rejected" },
  },
};
const submittedId = "bbbb0000000000000000000000000002";
let submittedJob, submittedForm;
const browser = await launchReviewBrowser();
const page = await browser.newPage({ viewport: { width: 1440, height: 1050 } });
const errors = [],
  writes = [];
page.on("pageerror", (e) => errors.push(e.message));
try {
  await page.route("**/api/**", async (route) => {
    const req = route.request(),
      p = new URL(req.url()).pathname;
    const json = (value) => route.fulfill({ json: value });
    if (p === "/api/jobs" && req.method() === "POST") {
      submittedForm = await new Response(req.postDataBuffer(), {
        headers: { "content-type": req.headers()["content-type"] },
      }).formData();
      submittedJob = {
        ...job,
        id: submittedId,
        name: submittedForm.get("name"),
      };
      return json(submittedJob);
    }
    if (p === `/api/jobs/${submittedId}`) return json(submittedJob);
    if (p === `/api/jobs/${submittedId}/timeline`) return json({ items: [] });
    if (p === "/api/jobs/page")
      return json({ items: [job], cursor: "fixture", before: null });
    if (p === "/api/jobs/changes")
      return json({ items: [], cursor: "fixture", more: false });
    if (p === `/api/jobs/${id}`) return json(job);
    if (p === `/api/jobs/${id}/timeline`) return json({ items: [] });
    if (p.endsWith("/events"))
      return route.fulfill({
        contentType: "text/event-stream",
        body: ": fixture\n\n",
      });
    if (p === "/api/models")
      return json({
        default_model: "test-model",
        items: [
          {
            id: "test-model",
            name: "测试模型",
            supports_image: true,
            efforts: ["medium"],
            default_effort: "medium",
          },
          {
            id: "adjustable",
            name: "多档模型",
            supports_image: true,
            efforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
            default_effort: "low",
          },
          {
            id: "provider-default",
            name: "服务默认模型",
            supports_image: true,
            efforts: ["low"],
          },
        ],
      });
    if (p === "/api/ai/settings") return json({ default_provider: "codex" });
    if (p.startsWith("/api/drafts/"))
      return json({ document: null, revision: 0 });
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method())) {
      writes.push(p);
      return route.fulfill({
        status: 500,
        json: { detail: "验收禁止写入真实服务" },
      });
    }
    return route.continue();
  });
  await page.goto(`${base}/?project=${id}&tab=activity#workspace`);
  await expect(
    page.getByRole("heading", { name: "换一张更合适的户型图" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "继续生成", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "更换图片", exact: true }).click();
  const examples = page.getByRole("region", { name: "户型图上传正反示例" });
  await expect(examples).toBeVisible();
  await expect(examples.locator("figure")).toHaveCount(4);
  await expect(page.locator("#task-name")).toHaveValue(job.name);
  await expect(
    page.locator("textarea").filter({ visible: true }).first(),
  ).toHaveValue(job.options.style_description);
  await expect(page.getByLabel("设计要求", { exact: false })).toHaveValue(
    job.options.notes,
  );
  await expect(
    page.getByText("设计偏好已带入，请选择新的户型图。原任务和原图仍保留。"),
  ).toBeVisible();
  await examples.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${output}/desktop.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await examples.scrollIntoViewIfNeeded();
  await expect(examples).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({ path: `${output}/mobile.png` });
  await page.getByRole("button", { name: /使用示例户型/ }).click();
  await expect(page.getByLabel("设计要求", { exact: false })).toHaveValue(
    job.options.notes,
  );
  job.options.creation_mode = "roam";
  await page.goto(base + "/#new-roam");
  const caption = page.locator(".file-caption");
  const name = page.locator("#task-name");
  const details = page.locator("summary").filter({ hasText: "漫游名称与备注" });
  await page
    .getByLabel("选择户型图", { exact: true })
    .setInputFiles("public/sample-floorplan.png");
  await details.click();
  await name.fill("独立的漫游草稿");
  await page.getByRole("button", { name: "打开效果图", exact: true }).click();
  await page.goto(`${base}/?project=${id}&tab=activity#workspace`);
  await page.getByRole("button", { name: "更换图片", exact: true }).click();
  const generate = page.getByRole("button", {
    name: "生成漫游白模",
    exact: true,
  });
  await expect(generate).toBeVisible();
  await expect(name).toHaveValue(job.name);
  await page.getByRole("button", { name: /使用示例户型/ }).click();
  await details.click();
  await name.fill("更换后的漫游");
  await page.getByRole("button", { name: "新建方案", exact: true }).click();
  await expect(name).toHaveValue("独立的漫游草稿");
  await expect(caption).toContainText("sample-floorplan.png");
  await page.goBack();
  await page.reload();
  await expect(name).toHaveValue("更换后的漫游");
  await expect(caption).toContainText("示例户型.png");
  await page.getByRole("button", { name: "清空重填" }).click();
  await expect(name).toHaveValue("");
  await expect(page.locator(".upload-drop img")).toHaveCount(0);
  await page.getByRole("button", { name: /使用示例户型/ }).click();
  await generate.click();
  await expect(page).toHaveURL(/#roam$/);
  expect(submittedForm.get("creation_mode")).toBe("roam");
  expect(submittedForm.get("file").name).toBe("示例户型.png");
  await page.getByRole("button", { name: "新建方案", exact: true }).click();
  await expect(name).toHaveValue("独立的漫游草稿");
  await expect(caption).toContainText("sample-floorplan.png");
  const missingId = "0".repeat(32);
  const detailPath = `**/api/jobs/${missingId}`;
  let status = 404;
  await page.route(detailPath, (route) => route.fulfill({
    status,
    json: status === 200 ? { ...job, id: missingId } : { detail: "读取失败" },
  }));
  await page.route(detailPath + "/timeline*", (route) => route.fulfill({ json: { items: [] } }));
  await page.goto(`${base}/?project=${missingId}#roam`);
  await expect(page.getByText("当前工作台找不到这个方案")).toBeVisible();
  status = 503;
  await page.getByRole("button", { name: "重新读取方案" }).click();
  await expect(page.getByText("暂时无法读取方案")).toBeVisible();
  status = 200;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText("白模未完成")).toBeVisible();

  await page.goto(base + "/?project=sample#new-model");
  const picker = page.getByLabel("选择户型图", { exact: true });
  const submit = page.locator(".generation-footer [type=submit]");
  const example = page.getByRole("button", { name: "使用示例户型" });
  await expect(example).toBeEnabled();
  await expect(page.locator("#project-effort")).toContainText("中仅此档位");
  await expect(page.locator("#project-effort input")).toHaveCount(0);
  const model = page.locator("#project-model");
  const effort = page.locator("#project-effort");
  await model.selectOption("adjustable");
  await expect(effort.getByRole("radio")).toHaveCount(6);
  await expect(effort.getByRole("radio", { name: "中" })).toBeChecked();
  await model.selectOption("provider-default");
  const fallback = effort.getByRole("radio", { name: "服务默认" });
  await expect(fallback).toBeChecked();
  await effort.getByRole("radio", { name: "低" }).check();
  await fallback.check();
  await expect(fallback).toBeChecked();
  await model.selectOption("test-model");
  await picker.setInputFiles({
    name: "损坏.png", mimeType: "image/png", buffer: Buffer.from("invalid"),
  });
  await expect(page.getByText("无法读取图片，请更换户型图")).toBeVisible();
  await expect(submit).toBeDisabled();
  const sample = Promise.withResolvers();
  await page.route("**/sample-floorplan.png", (route) => sample.resolve(route), { times: 1 });
  await example.click();
  const pendingSample = await sample.promise;
  await picker.setInputFiles("public/sample-floorplan.png");
  await pendingSample.fulfill({ path: "public/sample-floorplan.png" });
  await expect(submit).toBeEnabled();
  await page.getByRole("button", { name: "裁剪、旋转与纠偏" }).click();
  await page.getByLabel("图片旋转角度").fill("90");
  await page.getByRole("button", { name: "使用处理后的图片" }).click();
  await expect(caption).toContainText("sample-floorplan-已整理.png");

  const delayed = Promise.withResolvers();
  await page.route("**/api/jobs", (route) => delayed.resolve(route), { times: 1 });
  await submit.click();
  const previous = await delayed.promise;
  await page.getByRole("button", { name: "打开效果图" }).click();
  await page.getByRole("button", { name: "新建方案", exact: true }).click();
  await name.fill("第二份方案");
  await page.getByRole("button", { name: "打开效果图" }).click();
  await previous.fulfill({ json: { ...job, name: "后台完成的方案" } });
  await page.getByRole("button", { name: "我的方案", exact: true }).click();
  await expect(page.locator(".task-card").filter({ hasText: "后台完成的方案" })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("project")).toBe("sample");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "新建方案", exact: true }).click();
  await expect(name).toHaveValue("第二份方案");
  await page.reload();
  await expect(name).toHaveValue("第二份方案");
  expect(errors).toEqual([]);
  expect(writes).toEqual([]);
  console.log(
    "通过：换图恢复、慢请求和草稿隔离、断网重试、损坏图片、旋转、移动端布局。提交已隔离。",
  );
} catch (e) {
  await page.screenshot({ path: `${output}/failure.png`, fullPage: true });
  await writeFile(
    `${output}/failure.txt`,
    await page.locator("body").innerText(),
  );
  throw e;
} finally {
  await browser.close();
}

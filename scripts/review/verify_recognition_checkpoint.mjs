import { expect } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { launchReviewBrowser } from "./browser.mjs";

const base = process.env.REVIEW_URL;
if (!base)
  throw new Error(
    "请通过 node scripts/prelaunch.mjs --recognition-checkpoint 启动隔离验收",
  );
const output = "data/visual-review/recognition-checkpoint";
await mkdir(output, { recursive: true });
const browser = await launchReviewBrowser();
const errors = [],
  checks = [];
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  });
  page.on("pageerror", (error) => errors.push(error.message));
  // Exercise fast recognition recovery through the API using the same UI submission.
  await page.route("**/api/jobs", async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.continue();
    const form = await new Response(request.postDataBuffer(), {
      headers: { "content-type": request.headers()["content-type"] },
    }).formData();
    expect(form.get("recognition_mode")).toBe("precise");
    form.set("recognition_mode", "fast");
    const body = new Response(form);
    await route.continue({
      headers: { ...request.headers(), "content-type": body.headers.get("content-type") },
      postData: Buffer.from(await body.arrayBuffer()),
    });
  });
  await page.goto(base);
  await page.getByRole("button", { name: "新建方案", exact: true }).click();
  const choice = page.getByRole("radio", {
    name: "先核对平面图",
    exact: true,
  });
  await expect(choice).toBeVisible();
  await expect(choice).not.toBeChecked();
  await choice.scrollIntoViewIfNeeded();
  await page.screenshot({ path: output + "/choice-desktop.png" });
  const footer = page.locator(".generation-footer");
  const form = page.locator(".new-task-page > form");
  const automatic = page.getByRole("radio", { name: "自动生成", exact: true });
  for (const width of [500, 600, 800]) {
    await form.evaluate((el, px) => {
      el.style.width = px + "px";
    }, width);
    const initial = await footer.boundingBox();
    await choice.check();
    expect(
      await footer.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    expect((await footer.boundingBox()).height).toBe(initial.height);
    await automatic.check();
  }
  await form.evaluate((el) => el.style.removeProperty("width"));
  checks.push("宽屏内压窄表单时底栏无横向溢出，切换核对方式高度稳定");
  await page.setViewportSize({ width: 390, height: 844 });
  await choice.scrollIntoViewIfNeeded();
  await choice.check();
  await expect(page.locator(".generation-review-choice")).toContainText(
    "确认一次后建模",
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({ path: output + "/choice-mobile.png" });
  checks.push("新建页显示自动生成与平面核对选项，手机可操作且无横向溢出");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole("button", { name: /使用示例户型/ }).click();
  const submitted = page.waitForResponse(
    (r) => r.url().endsWith("/api/jobs") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "开始识别户型", exact: true }).click();
  const created = await submitted;
  expect(created.status()).toBe(201);
  const job = await created.json();
  expect(job.options.recognition_mode).toBe("fast");
  const review = page.locator(".structure-review");
  await expect(
    review.getByRole("heading", { name: "先确认结构，再生成三维" }),
  ).toBeVisible({ timeout: 30000 });
  await expect(review).toContainText("唯一一次确认");
  await expect(review).toContainText("6.0 厘米");
  await expect(
    review.getByRole("img", { name: "识别出的墙体、房间和门窗结构图" }),
  ).toBeVisible();
  await expect(
    review.getByRole("button", { name: "已核对，继续生成" }),
  ).toBeEnabled();
  const paused = await (
    await page.request.get(`${base}/api/jobs/${job.id}`)
  ).json();
  expect(paused.status).toBe("awaiting_review");
  expect(paused.progress).toBe(45);
  expect(paused.result.ai_review.method).toBe("automatic_resolution");
  await page.screenshot({
    path: output + "/checkpoint-desktop.png",
    fullPage: true,
  });
  await page.reload();
  await expect(review).toContainText("6.0 厘米");
  await page.setViewportSize({ width: 390, height: 844 });
  await review
    .getByRole("button", { name: "已核对，继续生成" })
    .scrollIntoViewIfNeeded();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: output + "/checkpoint-mobile.png",
    fullPage: true,
  });
  checks.push("AI 自动修正墙端后只在转三维前展示平面图，刷新保留同一次确认");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await review
    .getByRole("button", { name: "调整识别结构", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "返回结构核对", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: "我已核对修改后的墙体和门窗" }),
  ).toHaveCount(0);
  const confirm = page.getByRole("button", {
    name: "确认修改并继续生成",
    exact: true,
  });
  await expect(confirm).toBeEnabled();
  await confirm.click();
  checks.push("进入平面编辑器后可直接一次确认并生成，无需再勾选或返回审核页");
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`${base}/api/jobs/${job.id}`)).json())
          .status,
      { timeout: 120000 },
    )
    .toBe("succeeded");
  const final = await (
    await page.request.get(`${base}/api/jobs/${job.id}`)
  ).json();
  expect(final.result.consistency.source_reviewed).toBe(true);
  expect(final.result.consistency.geometry_verified).toBe(true);
  const model = await page.request.get(
    `${base}/api/jobs/${job.id}/artifacts/model.glb`,
  );
  expect((await model.body()).subarray(0, 4).toString()).toBe("glTF");
  checks.push(
    "接受后继续家具规划与真实 GLB 建模，确认记录与实际几何校验均通过",
  );
  expect(errors).toEqual([]);
  await writeFile(
    output + "/report.json",
    JSON.stringify({ checks, errors }, null, 2),
  );
  console.log(JSON.stringify({ checks, errors }));
} finally {
  await browser.close();
}

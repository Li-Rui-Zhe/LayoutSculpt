import { expect } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { launchReviewBrowser } from "./browser.mjs";
import { toDraft } from "../../frontend/src/editor/geometry.js";
import { identifyObjects } from "../../frontend/src/editor/objectIdentity.js";

const base = process.env.REVIEW_URL;
if (!base) throw new Error("请通过 test:prelaunch 使用独立验收服务");
const browser = await launchReviewBrowser();
const errors = [],
  checks = [];
const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
page.on("pageerror", (error) => errors.push(error.message));
try {
  const jobs = await (await page.request.get(`${base}/api/jobs/page`)).json();
  const completed = jobs.items.find((item) => item.status === "succeeded");
  if (!completed) throw new Error("缺少预上线流程生成的测试任务");
  let current = { ...completed, status: "running", result: null };
  const listed = () => ({
    items: [current],
    cursor: "review-cursor",
    before: null,
  });
  await page.route("**/api/jobs/page*", (route) =>
    route.fulfill({ json: listed() }),
  );
  await page.route("**/api/jobs/changes*", (route) =>
    route.fulfill({ json: listed() }),
  );
  await page.route(`**/api/jobs/${completed.id}`, (route) =>
    route.fulfill({ json: current }),
  );
  await page.route(`**/api/jobs/${completed.id}/events*`, (route) =>
    route.fulfill({ contentType: "text/event-stream", body: ": waiting\n\n" }),
  );
  // Edge 冷启动时页面外壳会先出现。等目标方案返回，再检查交付区内容。
  const [detail] = await Promise.all([
    page.waitForResponse(`${base}/api/jobs/${completed.id}`),
    page.goto(`${base}/?project=${completed.id}&tab=assets`),
  ]);
  expect(detail.ok()).toBe(true);
  expect(await detail.json()).toMatchObject({
    id: completed.id,
    status: "running",
  });
  await expect(
    page.getByRole("heading", { name: "成果将在这里汇集" }),
  ).toBeVisible({ timeout: 15000 });
  current = { ...completed, updated_at: new Date().toISOString() };
  await page.evaluate(() =>
    window.dispatchEvent(new Event("habitat:runtime-changed")),
  );
  await expect(
    page.getByRole("button", { name: /下载最新成果包|更新并导出成果包/ }),
  ).toBeEnabled({ timeout: 15000 });
  checks.push("交付页等待生成完成后自动核对并允许导出");
  await page.unrouteAll({ behavior: "wait" });

  const key = `habitat-edit:${completed.id}`;
  const layout = await (await page.request.get(base + completed.result.layout_url)).json();
  const draft = identifyObjects(toDraft(layout), true);
  const named = (title) => ({ ...draft, layout: { ...draft.layout, title } });
  await page.evaluate(({ key, local }) => localStorage.setItem(key, JSON.stringify(local)), {
    key,
    local: { version: 1, document: named("浏览器修改"), baseDocument: named("同步前") },
  });
  const writes = [];
  await page.route(`**/api/drafts/edit:${completed.id}`, (route) => {
    if (route.request().method() === "POST") writes.push(route.request().postDataJSON());
    return route.fulfill({ json: { revision: 2, document: named("服务端修改") } });
  });
  await page.goto(`${base}/?project=${completed.id}&tab=edit&editorView=plan#workspace`);
  const conflict = page.getByText(/本地修改与服务端草稿存在冲突/);
  await expect(conflict).toBeVisible();
  await page.reload();
  await expect(conflict).toBeVisible();
  await page.getByRole("button", { name: "查看布局问题" }).click();
  await page.getByRole("button", { name: "使用服务端草稿" }).click();
  await expect(conflict).toHaveCount(0);
  const backup = await page.evaluate((key) =>
    JSON.parse(localStorage.getItem(key + ":recovery-backup")), key);
  expect(backup.local.layout.title).toBe("浏览器修改");
  expect(backup.remote.layout.title).toBe("服务端修改");
  expect(writes).toEqual([]);
  checks.push("刷新保留草稿冲突，选择服务端后备份两份内容，没有自动覆盖");
  await page.unrouteAll({ behavior: "wait" });

  let offline = true;
  await page.route("**/api/drafts/library:new", (route) =>
    offline
      ? route.fulfill({ status: 503, json: { detail: "模拟连接中断" } })
      : route.continue(),
  );
  await page.goto(`${base}/#library`);
  await expect(
    page.getByRole("button", { name: "重试同步", exact: true }),
  ).toBeVisible();
  // 首次需要建立素材索引；等待卡片就绪后才验证收藏的断线恢复。
  await expect(page.locator(".library-card").first()).toBeVisible({ timeout: 60000 });
  const count = await page.locator(".library-card").count();
  expect(count).toBeLessThanOrEqual(48);
  const more = page.getByRole("button", { name: /加载更多素材/ });
  if (await more.count()) {
    const list = page.locator(".library-browser");
    await list.hover({ position: { x: 40, y: 40 } });
    await page.mouse.wheel(0, await list.evaluate((el) => el.scrollHeight));
    await expect(more).toBeInViewport({ ratio: 1 });
    await more.click();
    expect(await page.locator(".library-card").count()).toBeGreaterThan(count);
  }
  await page.getByRole("button", { name: "☆ 收藏素材", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "★ 已收藏", exact: true }),
  ).toBeVisible();
  offline = false;
  await page.getByRole("button", { name: "重试同步", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "重试同步", exact: true }),
  ).toHaveCount(0);
  await expect
    .poll(async () => {
      const value = await (
        await page.request.get(`${base}/api/drafts/library:new`)
      ).json();
      return value.document?.favorites?.length || 0;
    })
    .toBeGreaterThan(0);
  checks.push("断线时收藏可操作、恢复后同步，素材卡片分批展示");
  await page.unrouteAll({ behavior: "wait" });

  // DIY/素材预览和主场景分别拥有渲染器，两个入口都覆盖。
  for (const url of [
    `${base}/#library`,
    `${base}/?project=sample&tab=design`,
  ]) {
    await page.goto(url);
    const selector = url.includes("#library")
      ? ".diy-preview canvas"
      : "#viewport canvas";
    await expect(page.locator(selector)).toBeVisible({ timeout: 30000 });
    await page.locator(selector).evaluate(async (canvas) => {
      // 等首帧完成，确保素材预览和主视口都已绑定上下文恢复监听器。
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const extension = canvas
        .getContext("webgl2")
        .getExtension("WEBGL_lose_context");
      if (!extension) throw new Error("验收设备不支持模拟上下文丢失");
      extension.loseContext();
    });
    await expect(
      page.getByRole("button", { name: "恢复三维预览", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "恢复三维预览", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "恢复三维预览", exact: true }),
    ).toHaveCount(0, { timeout: 30000 });
    expect(
      await page
        .locator(selector)
        .evaluate((canvas) => {
          const gl = canvas.getContext("webgl2");
          return !gl.isContextLost() && gl.drawingBufferWidth > 0 && gl.drawingBufferHeight > 0;
        }),
    ).toBe(true);
  }
  checks.push("主场景与素材预览均可恢复 WebGL 上下文，无需整页刷新");

  const original = await (await page.request.get(base)).text();
  const updated = original.replace(
    /\/assets\/index-[^"\s]+\.js/,
    "/assets/index-new-review.js",
  );
  expect(updated).not.toBe(original);
  // 暂扣首次检查的旧版本响应，确保切回页面时检查仍在进行。
  let firstCheck;
  let requests = 0;
  await page.route(`${base}/`, (route) => {
    requests++;
    if (requests === 1) {
      firstCheck = route;
      return;
    }
    return route.fulfill({ contentType: "text/html", body: updated });
  });
  await page.goto(`${base}/?project=sample#new-model`, { waitUntil: "domcontentloaded" });
  await expect.poll(() => requests, { timeout: 15000 }).toBe(1);
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("focus"));
  });
  await firstCheck.fulfill({ contentType: "text/html", body: original });
  const notice = page.getByRole("status", { name: "工作台更新" });
  await expect(notice).toBeVisible();
  expect(requests).toBe(2);
  await page.getByRole("button", { name: "稍后更新" }).click();
  await expect(notice).toHaveCount(0);
  checks.push("版本检查期间多次切回只补查一次，新版提示可关闭并继续设计");
  expect(errors).toEqual([]);
  console.log(JSON.stringify({ checks, errors }, null, 2));
} finally {
  await mkdir("data/visual-review/resilience", { recursive: true });
  await writeFile(
    "data/visual-review/resilience/report.json",
    JSON.stringify({ checks, errors }, null, 2),
  );
  await browser.close();
}

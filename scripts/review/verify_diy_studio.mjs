import { expect } from "@playwright/test";
import { launchReviewBrowser, openInspector } from "./browser.mjs";
const base = process.env.REVIEW_URL;
if (!base)
  throw new Error("请通过 node scripts/prelaunch.mjs --diy 使用独立验收服务。");
const browser = await launchReviewBrowser();
const page = await browser.newPage({ viewport: { width: 1560, height: 980 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.setDefaultTimeout(45000);
const button = (name) => page.getByRole("button", { name, exact: true });
try {
  await page.goto(base + "/#diy");
  await page
    .locator(".diy-templates")
    .getByRole("button", { name: "餐椅" })
    .click();
  const name = page.getByLabel("DIY 素材名称", { exact: true });
  const originalName = await name.inputValue();
  await name.fill("回归餐椅");
  await button("撤销 DIY 修改").click();
  await expect(name).toHaveValue(originalName);
  await button("重做 DIY 修改").click();
  await expect(name).toHaveValue("回归餐椅");
  const saved = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === "/api/diy/assets" &&
      r.request().method() === "POST",
  );
  await page.locator("[data-diy-save]").click();
  const response = await saved;
  expect(response.status()).toBe(201);
  const value = await response.json();
  const assetBtn = page
    .locator(".diy-assets button")
    .filter({ hasText: "回归餐椅" });
  await expect(assetBtn).toBeVisible({ timeout: 15000 });
  await name.fill("餐椅修改");
  const revisionSave = page.waitForResponse(
    (r) => r.url().endsWith("/save") && r.request().method() === "POST",
  );
  await page.locator("[data-diy-save]").click();
  expect((await revisionSave).status()).toBe(200);
  await expect(page.locator(".diy-assets")).toContainText("餐椅修改");
  await page.getByLabel("搜索 DIY 素材").fill("不存在的名字");
  await expect(page.getByText("没有匹配的素材，试试其他名称。")).toBeVisible();
  await page.getByLabel("搜索 DIY 素材").fill("");
  await button("移出素材库").click();
  await page.locator(".diy-confirm button").first().click();
  await expect(page.locator(".diy-assets button")).toHaveCount(0);
  await expect(name).toHaveCount(0);
  await page.getByText("已移出素材 · 可恢复").click();
  await button("恢复").click();
  await expect(page.locator(".diy-assets button")).toHaveCount(1);
  await page.locator(".diy-assets button").first().click();
  await expect(name).toHaveValue("餐椅修改");
  console.log("DIY 模板、编辑、撤销重做、两次真实保存、检索、移除恢复通过");
  // 保存后的同一件家具用于验证 GLB 下载、导入和概览。
  const ready = await (
    await page.request.get(base + "/api/diy/assets/" + value.id)
  ).json();
  const model = await page.request.get(
    base + "/api/diy/assets/" + value.id + "/model.glb",
  );
  expect(model.ok()).toBeTruthy();
  const modelBytes = await model.body();
  expect(modelBytes.toString("ascii", 0, 4)).toBe("glTF");
  await page.getByLabel("锁定部件", { exact: true }).check();
  await page
    .locator(".diy-templates")
    .getByRole("button", { name: "书桌" })
    .click();
  await page.locator(".diy-confirm button").first().click();
  await expect(name).toHaveValue(/书桌/);
  await expect(name).toBeVisible();
  console.log("锁定部件后创建另一模板通过");
  await page.goto(base + "/#workspace");
  await page
    .getByLabel("导入三维模型")
    .setInputFiles({
      name: "测试家具.glb",
      mimeType: "model/gltf-binary",
      buffer: modelBytes,
    });
  await openInspector(page, "概览");
  await expect(page.locator(".overview-panel")).toContainText("测试家具.glb");
  await expect(page.locator(".project-title .status-badge")).toHaveText(
    "本地导入",
  );
  await expect(page.locator(".sample-overview")).toHaveCount(0);
  await expect(page.getByText("复制示例，开始我的设计")).toHaveCount(0);
  console.log("GLB 下载、导入及示例隔离通过");
  await page.close();
  // 固定排队响应，确保跨过一次完整的列表轮询周期。
  const queue = await browser.newPage({
    viewport: { width: 1440, height: 950 },
  });
  queue.on("pageerror", (e) => errors.push(e.message));
  const running = {
    ...ready,
    id: crypto.randomUUID(),
    status: "running",
    name: "生成中测试",
    request: { prompt: "原木椅子" },
    design: null,
  };
  let listCalls = 0,
    detailCalls = 0,
    lateResponse;
  await queue.route("**/api/diy/assets", (route) => {
    listCalls++;
    return route.fulfill({ json: { items: [running, ready] } });
  });
  await queue.route("**/api/diy/assets/" + running.id, (route) => {
    detailCalls++;
    if (detailCalls === 4) {
      lateResponse = route;
      return;
    }
    return route.fulfill({ json: running });
  });
  await queue.route("**/api/diy/assets/" + running.id + "/cancel", (route) =>
    route.fulfill({
      json: { ...running, status: "cancelled", error: "用户取消生成" },
    }),
  );
  await queue.route("**/api/drafts/diy:*", (route) =>
    route.fulfill({ json: { revision: 0, document: null } }),
  );
  await queue.goto(base + "/#diy");
  await queue.locator(".diy-assets button").first().click();

  await expect(queue.getByText("取消生成", { exact: true })).toBeEnabled({
    timeout: 15000,
  });
  const start = listCalls;
  await expect
    .poll(() => detailCalls, { timeout: 12000 })
    .toBeGreaterThanOrEqual(4);
  expect(listCalls).toBe(start);
  console.log(
    "单件生成检查，详情请求",
    detailCalls,
    "同期额外列表请求",
    listCalls - start,
  );
  const assets = queue.locator(".diy-assets button");
  await assets.filter({ hasText: ready.name }).click();
  const selected = queue.getByLabel("DIY 素材名称", { exact: true });
  await expect(selected).toHaveValue(ready.name);
  await lateResponse.fulfill({
    json: { ...running, status: "failed", error: "上个任务的延迟结果" },
  });
  await expect.poll(() => listCalls, { timeout: 10000 }).toBeGreaterThan(start);
  await expect(selected).toHaveValue(ready.name);
  await expect(queue.getByText(/上个任务的延迟结果/)).toHaveCount(0);
  console.log("切换素材后旧响应隔离、后台任务刷新通过");
  await assets.filter({ hasText: running.name }).click();
  await queue.getByText("取消生成", { exact: true }).click();
  await expect(queue.getByText(/用户取消生成/)).toBeVisible();
  await expect(queue.getByText("按原参数重新生成")).toBeVisible();
  await expect(queue.locator(".diy-assets")).toContainText("已取消");
  await queue.setViewportSize({ width: 390, height: 844 });
  await expect(queue.locator(".diy-request-shell")).toBeVisible();
  expect(
    await queue.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  console.log("取消生成、重试入口和移动端宽度通过");
  expect(errors).toEqual([]);
} finally {
  await browser.close();
}

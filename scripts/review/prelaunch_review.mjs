import { launchReviewBrowser, openInspector } from "./browser.mjs";
import { expect } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";

const base = process.env.REVIEW_URL || "http://127.0.0.1:8011";
const output = "data/visual-review/prelaunch";
await mkdir(output, { recursive: true });
const browser = await launchReviewBrowser();
const errors = [];
const checks = [];
try {
  const roam = await browser.newPage({ locale: "zh-CN" });
  roam.on("pageerror", (error) => errors.push(error.message));
  const modelRequests = [];
  roam.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith(".glb"))
      modelRequests.push(request.url());
  });
  await roam.goto(`${base}/#new-model`);
  await expect(roam.locator("summary").filter({ hasText: "高级设置" })).toBeVisible();
  await expect(roam.getByRole("button", { name: /查看.*俯视图/ })).toBeVisible();
  await roam.getByRole("button", { name: /真实漫游.*生成写实全景/ }).click();
  const roamOptions = roam
    .locator("summary")
    .filter({ hasText: "漫游名称与备注" });
  await expect(roam.getByLabel("漫游名称")).toBeHidden();
  await roamOptions.click();
  await expect(roam.getByLabel("漫游名称")).toBeVisible();
  await roamOptions.click();
  await expect(roam.getByRole("button", { name: "打开示例空间" })).toBeVisible();
  await expect(roam.locator("#viewport canvas")).toHaveCount(0);
  expect(modelRequests).toHaveLength(0);
  await roam.goto(`${base}/#roam`);
  const rooms = roam
    .getByRole("group", { name: "切换房间" })
    .getByRole("button");
  const resetView = roam.getByRole("button", { name: "回到初始视角" });
  await expect(resetView).toBeVisible({ timeout: 60000 });
  for (const room of [rooms.nth(1), rooms.first()]) {
    await room.click();
    await expect(room).toHaveAttribute("aria-pressed", "true");
    await expect(resetView).toBeVisible({ timeout: 60000 });
  }
  await roam.getByRole("button", { name: "整屋俯视", exact: true }).click();
  await expect(
    roam.getByRole("region", { name: "整屋白模俯视" }).locator("canvas"),
  ).toBeVisible();
  await roam.getByRole("button", { name: "垂直俯视" }).click();
  await roam.getByRole("button", { name: "立体鸟瞰" }).click();
  await roam.getByRole("button", { name: "室内白模", exact: true }).click();
  await expect(resetView).toBeVisible();
  expect(modelRequests).toHaveLength(1);
  checks.push("直达新建页不加载 GLB，进入漫游和切换房间共请求一次示例模型");

  await rooms.nth(1).click();
  const room = new URL(roam.url()).searchParams.get("roamRoom");
  expect(room).toBeTruthy();
  await roam.getByRole("button", { name: "装修与窗景" }).click();
  await roam.locator("#roam-prompt").fill("暖色木地板，浅灰色沙发");
  await roam.locator("#roam-exterior").selectOption("custom");
  await roam.getByLabel("自定义窗外景色").fill("远处的河岸");
  await roam.getByRole("button", { name: "调整布局" }).click();
  const back = roam.locator(".edit-save-bar").getByRole("button", { name: "返回漫游" });
  await expect(back).toBeVisible({ timeout: 60000 });
  await roam.reload();
  await back.click({ timeout: 60000 });
  await expect(resetView).toBeVisible({ timeout: 60000 });
  await expect(rooms.nth(1)).toHaveAttribute("aria-pressed", "true");
  expect(new URL(roam.url()).searchParams.get("roamRoom")).toBe(room);
  await expect(roam.locator("#roam-prompt")).toHaveValue("暖色木地板，浅灰色沙发");
  await expect(roam.getByLabel("自定义窗外景色")).toHaveValue("远处的河岸");
  await roam.close();
  checks.push("从漫游进入布局编辑，刷新编辑页再返回，保留房间、装修想法和窗景");

  const page = await browser.newPage({
    locale: "zh-CN",
    viewport: { width: 1600, height: 1050 },
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base);
  // 软件渲染首次编译材质较慢，等示例模型真正出帧。
  await expect(page.locator("#viewport canvas")).toBeVisible({
    timeout: 60000,
  });
  await page
    .getByRole("button", { name: "新建方案", exact: true })
    .first()
    .click();
  await page.getByRole("button", { name: /使用示例户型/ }).click();
  await expect(page.locator(".upload-drop img")).toBeVisible();
  await page.getByLabel("任务名称").fill("浏览器验收 · 独立测试数据");
  await page.locator("summary").filter({ hasText: "高级设置" }).click();
  await page
    .getByRole("radio", { name: "先核对平面图", exact: true })
    .check();
  await expect(
    page.getByRole("button", { name: "开始识别户型" }),
  ).toBeEnabled({ timeout: 30000 });
  await page.getByRole("button", { name: "开始识别户型" }).click();
  await expect(
    page.getByRole("heading", { name: "先确认结构，再生成三维" }),
  ).toBeVisible({ timeout: 30000 });
  await expect(
    page.getByRole("button", { name: "打开3D 设计" }),
  ).toHaveAttribute("aria-current", "page");
  const confirm = page.getByRole("button", {
    name: "已核对，继续生成",
    exact: true,
  });
  await expect(confirm).toBeEnabled();
  await page.getByRole("button", { name: "并排对照", exact: true }).click();
  await expect(page.getByAltText("用于核对的原始户型图")).toBeVisible();
  await page.screenshot({
    path: `${output}/structure-review.png`,
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await confirm.scrollIntoViewIfNeeded();
  await expect(confirm).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: `${output}/review-mobile.png`,
    fullPage: true,
  });
  await page.setViewportSize({ width: 1600, height: 1050 });
  checks.push("选择人工核对后停在核对页，通过明确确认按钮继续，无重复勾选");

  await page.reload();
  await expect(
    page.getByRole("heading", { name: "先确认结构，再生成三维" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "调整识别结构" }).click();
  await expect(
    page.getByRole("button", { name: "确认修改并继续生成" }),
  ).toBeEnabled();
  await expect(page.locator(".edit-save-bar input[type=checkbox]")).toHaveCount(0);
  await page.getByRole("button", { name: "返回结构核对", exact: true }).click();
  await confirm.click();
  await expect(page.locator("#viewport canvas")).toHaveAttribute(
    "data-model-url",
    /\/api\/jobs\/.+\/model.glb/,
    // 包含独立 Python 冷启动与真实 GLB 构建，不作为响应时间基准。
    { timeout: 120000 },
  );
  await openInspector(page, "外观");
  await expect(
    page.getByText("原图结构已人工核对 · 模型截面校验通过", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "收起设置面板", exact: true }).click();
  await page.getByRole("button", { name: /^环境：/ }).click();
  await page.getByRole("button", { name: "切换到夜晚", exact: true }).click();
  await expect(page.locator("#viewport canvas")).toHaveAttribute(
    "data-lighting-preset",
    "night",
  );
  expect(
    Number(
      await page
        .locator("#viewport canvas")
        .getAttribute("data-design-light-count"),
    ),
  ).toBeGreaterThan(0);
  checks.push(
    "刷新保留待核对状态，确认后真实 GLB 与一致性证明交付，夜晚灯具点亮",
  );

  await openInspector(page, "概览");
  await page.getByRole("button", { name: "改进方案", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "改进当前方案" }),
  ).toBeVisible();
  await expect(page.getByRole("radio")).toHaveCount(3);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "交付成果", exact: true }).click();
  const proofLink = page
    .locator("a.deliverable-card")
    .filter({ hasText: "结构一致性" });
  await expect(proofLink).toBeVisible();
  const proof = await (
    await page.request.get(
      new URL(await proofLink.getAttribute("href"), base).href,
    )
  ).json();
  expect(
    proof.source_reviewed && proof.geometry_verified && proof.outline_verified,
  ).toBe(true);
  await page.getByRole("button", { name: "进入人工设计", exact: true }).click();
  await page
    .locator(".edit-tool-tabs")
    .getByRole("button", { name: "家具", exact: true })
    .click();
  await expect(
    page.getByLabel("设计对象列表").getByRole("button").first(),
  ).toBeVisible({ timeout: 30000 });
  const objectList = page.getByLabel("设计对象列表").getByRole("button");
  const originalCount = await objectList.count();
  await page.getByLabel("对象面板").getByRole("button", { name: "添加" }).click();
  await page.getByLabel("新增家具类型").selectOption("chair");
  const startPlacement = page.getByRole("button", { name: "选择位置", exact: true });
  const placement = page.getByRole("region", { name: "家具放置" });
  await startPlacement.click();
  const angle = placement.locator("span");
  await expect(angle).toHaveText(/°/);
  const initialAngle = Number((await angle.innerText()).match(/(\d+)°/)[1]);
  await page.keyboard.press("r");
  await expect(angle).toContainText(((initialAngle + 90) % 360) + "°");
  await page.keyboard.press("Escape");
  await expect(placement).toHaveCount(0);
  await expect(page.getByRole("button", { name: "撤销设计" })).toBeDisabled();
  await startPlacement.click();
  await placement.getByRole("button", { name: "自动找空位" }).click();
  await placement.getByRole("button", { name: "确认放置" }).click();
  await expect(objectList).toHaveCount(originalCount + 1);
  await page.keyboard.press("Control+z");
  await expect(objectList).toHaveCount(originalCount);
  await page.keyboard.press("Control+Shift+z");
  await expect(objectList).toHaveCount(originalCount + 1);
  await page.getByRole("button", { name: "撤销设计" }).click();
  await expect(objectList).toHaveCount(originalCount);
  checks.push("家具预览旋转和取消不写草稿，确认后可一步撤销和重做");
  await objectList.first().click();
  await page.getByText("名称、类型与所属空间", { exact: true }).click();
  await page
    .getByRole("textbox", { name: "家具名称", exact: true })
    .fill("验收家具 · 新名称");
  await page.getByRole("textbox", { name: "家具名称", exact: true }).blur();
  await page.getByLabel("对象面板").getByRole("button", { name: "添加" }).click();
  await page.getByRole("button", { name: "从 GLB 素材库添加" }).click();
  const backToEditor = page.getByRole("button", { name: "返回人工设计" });
  await expect(backToEditor).toBeVisible();
  await page.keyboard.press("Control+z");
  await backToEditor.click();
  await expect(page.getByRole("button", { name: "撤销设计" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "重做设计" })).toBeDisabled();
  checks.push("在素材库按撤销键不会改动后台设计草稿");
  await page.locator(".editor-more summary").click();
  await page.getByRole("button", { name: "查看上一版（保留草稿）" }).click();
  await page.getByRole("button", { name: "交付成果", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "更新并导出成果包", exact: true }),
  ).toBeEnabled({ timeout: 15000 });
  const downloadReady = page.waitForEvent("download", { timeout: 90000 });
  const bundleReady = page.waitForResponse(
    (response) =>
      /\/api\/jobs\/[0-9a-f]{32}\/bundle$/.test(response.url()) &&
      response.ok(),
    { timeout: 90000 },
  );
  await page
    .getByRole("button", { name: "更新并导出成果包", exact: true })
    .click();
  const updatedDownload = await downloadReady;
  expect(await updatedDownload.failure()).toBeNull();
  const latestButton = page.getByRole("button", {
    name: "重新下载最新成果包",
    exact: true,
  });
  await expect(latestButton).toBeVisible();
  const latestId = new URL((await bundleReady).url()).pathname.split("/")[3];
  const latestModel = new RegExp(`/api/jobs/${latestId}/artifacts/model\\.glb`);
  const updatedLayout = await (
    await page.request.get(`${base}/api/jobs/${latestId}/artifacts/layout.json`)
  ).json();
  expect(
    updatedLayout.furniture.some((item) => item.name === "验收家具 · 新名称"),
  ).toBe(true);
  checks.push("人工修改家具后更新并导出，新模型包含最新草稿且自动下载成功");
  const repeatDownload = page.waitForEvent("download", { timeout: 90000 });
  await latestButton.click();
  const repeated = await repeatDownload;
  expect(repeated.suggestedFilename()).toBe(updatedDownload.suggestedFilename());
  expect(await repeated.failure()).toBeNull();
  await expect(page.getByRole("button", { name: "导出原版本效果图" })).toBeVisible();
  await page.getByRole("button", { name: "打开新版本", exact: true }).click();
  await expect(page.locator("#viewport canvas")).toHaveAttribute(
    "data-model-url",
    latestModel,
    { timeout: 60000 },
  );
  await page.getByRole("button", { name: "交付成果", exact: true }).click();
  await page.getByRole("button", { name: /前往设计预览/ }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  const image = page.getByAltText("当前任务的三维效果图");
  await expect(image).toBeVisible({ timeout: 60000 });
  const edge = await image.evaluate(async (element) => {
    await element.decode();
    return Math.max(element.naturalWidth, element.naturalHeight);
  });
  expect(edge).toBe(2048);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  checks.push(
    "统一改进入口和键盘关闭弹窗，成果页下载一致性证明并正确导出效果图",
  );

  await page.screenshot({
    path: `${output}/workspace-desktop.png`,
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.locator("#viewport canvas")).toHaveAttribute(
    "data-model-url",
    latestModel,
    { timeout: 60000 },
  );
  await expect(page.locator("#viewport canvas")).toBeVisible();
  await expect(page.locator(".design-panel > .canvas-loading")).toBeHidden();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "我的方案" }).click();
  await expect(page.locator("#task-drawer")).toBeVisible();
  const backdrop = page.getByRole("button", { name: "收起任务栏" });
  const backdropBox = await backdrop.boundingBox();
  await backdrop.click({
    position: { x: backdropBox.width - 12, y: backdropBox.height / 2 },
  });
  await page.screenshot({
    path: `${output}/workspace-mobile.png`,
    fullPage: true,
  });
  checks.push("打开新版本后预览和手机刷新均对应导出的模型，390 像素宽无横向溢出，任务栏可正常开关");

  await page.getByRole("button", { name: "我的方案" }).click();
  const more = page.getByRole("button", { name: "更多导航", exact: true });
  await more.click();
  await expect(page.locator("#task-drawer")).toBeHidden();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await expect(more).toBeFocused();
  await more.click();
  await page.getByRole("button", { name: "使用帮助", exact: true }).click();
  await page.getByText("本机数据与备份", { exact: true }).click();
  await expect(
    page.getByRole("button", { name: "下次启动备份", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "下次启动备份", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "取消安排", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "取消安排", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "取消安排", exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  checks.push("数据管理可安排及取消下次启动备份，不改动运行中的项目");

  const blocked = await browser.newPage({
    locale: "zh-CN",
    viewport: { width: 1440, height: 1000 },
  });
  blocked.on("pageerror", (error) => errors.push(error.message));
  await blocked.addInitScript(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("Storage unavailable", "QuotaExceededError");
    };
    Storage.prototype.getItem = () => {
      throw new DOMException("Storage unavailable", "SecurityError");
    };
  });
  await blocked.goto(`${base}/?project=${latestId}`);
  await expect(blocked.locator("#viewport canvas")).toHaveAttribute(
    "data-model-url",
    latestModel,
    { timeout: 30000 },
  );
  await expect(blocked.getByText(/浏览器存储不可用/)).toBeVisible();
  await blocked.getByRole("button", { name: /^环境：/ }).click();
  await blocked
    .getByRole("button", { name: "切换到夜晚", exact: true })
    .click();
  await expect(blocked.locator("#viewport canvas")).toHaveAttribute(
    "data-lighting-preset",
    "night",
  );
  await blocked
    .getByRole("button", { name: "新建方案", exact: true })
    .first()
    .click();
  await expect(blocked.getByLabel("任务名称")).toBeVisible();
  await blocked.locator("summary").filter({ hasText: "高级设置" }).click();
  await expect(blocked.getByLabel("生成模型", { exact: true })).toHaveValue(
    "test-default",
  );
  checks.push("浏览器存储受限时继续使用外观调整并明确提示");
  expect(errors).toEqual([]);
  const report = { checkedAt: new Date().toISOString(), base, checks, errors };
  await writeFile(`${output}/report.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.close();
}

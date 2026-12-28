// Run via pnpm test:prelaunch --gaussian against the isolated acceptance database.
import { expect } from "@playwright/test";
import { launchReviewBrowser } from "./browser.mjs";

const base = process.env.REVIEW_URL;
if (!base) throw Error("请通过独立验收服务运行高斯工作台测试。");
const browser = await launchReviewBrowser();
try {
  const context = await browser.newContext({
    viewport: { width: 1366, height: 850 },
  });
  const page = await context.newPage();
  const errors = [],
    loaded = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => loaded.push(request.url()));
  await page.goto(base + "/#new-model");
  await expect(
    page.getByRole("button", { name: /使用示例户型/ }),
  ).toBeVisible();
  expect(
    loaded.some((url) =>
      /gaussian-renderer|\/gaussian\/.*\.splat|three\.(core|module)|MountedViewport|DiyPreview/.test(
        url,
      ),
    ),
  ).toBe(false);
  await page.goto(base + "/?diyMode=furniture#diy");
  const menu = page.getByRole("navigation", { name: "DIY 设计类型" });
  await menu.getByRole("button", { name: "高斯溅射 DIY" }).click();
  async function waitForPreview(tab = page) {
    await expect(tab.locator(".gs-stage")).toHaveAttribute(
      "data-rendered",
      "true",
      { timeout: 60000 },
    );
  }
  await waitForPreview();
  const name = page.getByLabel("作品名称", { exact: true });
  const historyButton = page.getByRole("button", { name: "历史记录" });
  const history = page.getByRole("dialog", { name: "历史记录" });
  const entries = history.locator(".gs-item");
  async function checkHistory(count) {
    await historyButton.click();
    await expect(history).toBeVisible();
    if (count) {
      await expect(entries).toHaveCount(count);
      await expect(entries.first()).toHaveAttribute("aria-current", "true");
      await expect(entries.first().locator("img")).toHaveCount(1);
    } else {
      await expect(history.getByText(/暂无作品/)).toBeVisible();
    }
    await page.keyboard.press("Escape");
    await expect(history).toHaveCount(0);
  }
  await checkHistory(0);
  await expect(
    page.getByRole("button", { name: "上传一张照片并生成" }),
  ).toBeVisible();
  await expect(name).toHaveValue("青绿扶手椅示例");
  const height = page.getByLabel("摆放高度（厘米）");
  const place = page.getByRole("button", { name: "保存并加入家具素材库" });
  await expect(place).toBeEnabled();
  await expect(page.getByRole("button", { name: /翻转|水平转向/ })).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: "环拍重建", exact: true }).click();
  await expect(page.getByLabel("环拍照片或视频")).toHaveCount(1);
  await historyButton.click();
  await expect(history.locator(".gs-demo button")).toHaveCount(1);
  const sampleRequests = () => loaded.filter((url) => url.endsWith(".splat"));
  const initialRequests = sampleRequests().length;
  await history.getByRole("button", { name: "打开青绿扶手椅示例" }).click();
  await expect(page.getByLabel("单张家具照片")).toHaveCount(1);
  expect(sampleRequests()).toHaveLength(initialRequests);

  // A tab that was already open must pick up another tab's saved work.
  const secondTab = await context.newPage();
  secondTab.on("pageerror", (error) => errors.push(error.message));
  await secondTab.goto(base + "/?diyMode=gaussian#diy");
  await waitForPreview(secondTab);
  const secondName = secondTab.getByLabel("作品名称", { exact: true });
  await expect(secondName).toHaveValue("青绿扶手椅示例");
  await secondName.fill("跨页验收作品");
  await secondTab.getByRole("button", { name: "保存作品" }).click();
  await expect(secondTab.getByText(/已保存到此浏览器的历史记录/)).toBeVisible();
  await secondTab.close();
  await historyButton.click();
  await expect(entries).toHaveAccessibleName("跨页验收作品");
  await history.getByRole("button", { name: "移除 跨页验收作品" }).click();
  await history.getByRole("button", { name: "确认移除" }).click();
  await expect(history.getByText(/暂无作品/)).toBeVisible();
  await history.getByRole("button", { name: "关闭" }).click();

  await name.fill("验收高斯扶手椅");
  await height.fill("2001");
  await expect(place).toBeDisabled();
  await expect(page.getByText("请输入 1 至 2000 厘米。")).toBeVisible();
  const heightHint = page.getByText(/放入户型时高度会调整/);
  for (const value of ["1", "301"]) {
    await height.fill(value);
    await expect(heightHint).toBeVisible();
    await expect(place).toBeEnabled();
  }
  await height.fill("76.5");
  await expect(heightHint).toHaveCount(0);
  const upload = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === "/api/library/import" &&
      r.request().method() === "POST",
  );
  await place.click();
  const response = await upload;
  expect(response.status()).toBe(201);
  expect((await response.json()).dimensions[2]).toBeCloseTo(0.765, 3);
  await expect(page.getByRole("region", { name: "素材库页面" })).toBeVisible();
  await expect(
    page.locator(".library-card").filter({ hasText: "验收高斯扶手椅" }).first(),
  ).toBeVisible({ timeout: 20000 });
  const listing = await (
    await page.request.get(base + "/api/library/assets")
  ).json();
  const item = listing.items.find(
    (i) => i.source === "imported" && i.name.includes("验收高斯扶手椅"),
  );
  expect(item.placeable).toBe(true);
  const template = await page.request.post(base + "/api/library/placement", {
    data: { id: item.id },
    headers: { Origin: base },
  });
  expect(template.ok()).toBe(true);
  expect((await template.json()).height).toBeCloseTo(0.765, 3);
  await page.goto(base + "/?diyMode=gaussian#diy");
  await historyButton.click();
  await page
    .getByRole("button", { name: "验收高斯扶手椅", exact: true })
    .click();
  await expect(history).toHaveCount(0);
  await expect(name).toHaveValue("验收高斯扶手椅");
  await expect(height).toHaveValue("76.5");
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "导出 SPLAT" }).click();
  const download = await downloaded;
  expect(download.suggestedFilename()).toBe("验收高斯扶手椅.splat");
  await page.getByLabel("导入高斯文件").setInputFiles({
    name: "bad.splat",
    mimeType: "application/octet-stream",
    buffer: Buffer.alloc(31),
  });
  await expect(
    page.getByRole("alert").filter({ hasText: "文件长度无效" }),
  ).toBeVisible();
  await expect(name).toHaveValue("验收高斯扶手椅");
  // A one-pixel white margin disappears when the CPU preview resizes these
  // frames. The second capture genuinely extends past both image edges.
  await page.route("**/api/diy/gaussian/runtime", (route) =>
    route.fulfill({ json: { available: false } }),
  );
  await page.getByRole("button", { name: "环拍重建", exact: true }).click();
  for (const margin of [1, 0]) {
    const frames = await page.evaluate((margin) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 600;
      const ctx = canvas.getContext("2d");
      return Array.from({ length: 12 }, (_, i) => {
        ctx.fillStyle = "white";
        ctx.fillRect(0, 0, 600, 600);
        ctx.fillStyle = `rgb(${105 + Math.round(45 * Math.cos((i * Math.PI) / 6))}, 86, 45)`;
        ctx.fillRect(margin, 190, 600 - 2 * margin, 220);
        return canvas.toDataURL().split(",")[1];
      });
    }, margin);
    await page.getByLabel("环拍照片或视频").setInputFiles(
      frames.map((data, i) => ({
        name: `view-${i}.png`,
        mimeType: "image/png",
        buffer: Buffer.from(data, "base64"),
      })),
    );
    if (margin) {
      await expect(page.getByText(/已根据 12 个视角生成/)).toBeVisible({
        timeout: 30000,
      });
      await checkHistory(2);
    } else {
      await expect(
        page.getByRole("alert").filter({ hasText: "主体碰到画面边缘" }),
      ).toBeVisible({ timeout: 30000 });
      await checkHistory(2);
    }
  }
  await page.reload();
  await waitForPreview();
  await expect(name).toHaveValue("环拍家具");
  await checkHistory(2);
  await expect(
    page.getByRole("button", { name: "环拍照片与重建对照" }),
  ).toBeVisible();
  await expect(height).toHaveValue("80");
  await height.fill("106");
  await historyButton.click();
  await entries.first().click();
  await expect(history).toHaveCount(0);
  await expect(height).toHaveValue("106");
  await page.route("**/api/diy/gaussian/refinement", (route) =>
    route.fulfill({
      json: { strategy: "texture", model: "验收模型", reason: "细化纹理" },
    }),
  );
  const refine = page.getByRole("button", { name: "AI 再优化" });
  await height.fill("0");
  await expect(refine).toBeDisabled();
  await height.fill("106");
  await refine.click();
  await expect(page.getByText("验收模型 · 细化纹理")).toBeVisible({
    timeout: 60000,
  });
  await height.fill("91");
  await page.getByRole("button", { name: "对比原版" }).click();
  await expect(height).toHaveValue("106");
  await page.getByRole("button", { name: "查看优化版" }).click();
  await expect(height).toHaveValue("91");
  await checkHistory(3);
  if (process.env.REVIEW_GAUSSIAN_PHOTO) {
    const photo = page.getByLabel("单张家具照片");
    const progress = page.getByRole("progressbar", { name: "单图生成进度" });
    await page
      .getByLabel("环拍照片或视频")
      .setInputFiles(process.env.REVIEW_GAUSSIAN_PHOTO);
    await expect(
      page.getByRole("button", { name: "单图生成" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(progress).toBeVisible();
    await expect(progress).toHaveAttribute("aria-valuenow", /[2-5]/, {
      timeout: 30000,
    });
    await page.getByRole("button", { name: "取消", exact: true }).click();
    await expect(progress).toHaveCount(0);
    // Retry immediately, while the first CPU process may still be exiting.
    const generated = page.waitForResponse(
      (r) => r.url().endsWith("/api/diy/gaussian/single"),
      { timeout: 510000 },
    );
    await photo.setInputFiles(process.env.REVIEW_GAUSSIAN_PHOTO);
    await expect(progress).toBeVisible();
    const result = await generated;
    expect(result.status()).toBe(200);
    await expect(progress).toHaveCount(0);
    const count = Number(result.headers()["x-splat-count"]);
    expect(count).toBeGreaterThan(500);
    await expect(page.getByText(/单图生成 · TripoSR/)).toBeVisible();
    await expect(page.getByText(/已自动保存到历史记录/)).toBeVisible();
    await checkHistory(4);
    await page.reload();
    await waitForPreview();
    await expect(page.getByText(/单图生成 · TripoSR/)).toBeVisible();
    await expect(
      page.getByRole("button", { name: "原图与模型对照" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "AI 再优化" })).toHaveCount(
      0,
    );
    await name.fill("单图验收家具");
    await expect(height).toHaveValue("80");
    await height.fill("97");
    await page.getByRole("button", { name: "保存修改" }).click();
    await expect(page.getByText(/已保存到此浏览器的历史记录/)).toBeVisible();
    await historyButton.click();
    await expect(entries.first()).toHaveAccessibleName("单图验收家具");
    await expect(entries).toHaveCount(4);
    await history.getByRole("button", { name: "关闭" }).click();
    await page.reload();
    await waitForPreview();
    await expect(name).toHaveValue("单图验收家具");
    await expect(height).toHaveValue("97");
    const imported = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/library/import") &&
        r.request().method() === "POST",
    );
    await place.click();
    const saved = await imported;
    expect(saved.status(), await saved.text()).toBe(201);
    expect((await saved.json()).dimensions[2]).toBeCloseTo(0.97, 3);
    console.log("单图生成与原始网格入库通过，高斯数量", count);
  }
  expect(errors).toEqual([]);
  console.log(
    "高斯工作台通过：按需加载、厘米输入、真实 GLB 入库与放置模板、刷新重开、SPLAT 导出和错误文件恢复。",
  );
} finally {
  await browser.close();
}

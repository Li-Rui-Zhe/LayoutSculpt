// Run via pnpm test:prelaunch --gaussian against the isolated acceptance database.
import { expect } from "@playwright/test";
import { launchReviewBrowser } from "./browser.mjs";

const base = process.env.REVIEW_URL;
if (!base) throw Error("请通过独立验收服务运行高斯工作台测试。");
const browser = await launchReviewBrowser();
try {
  const page = await browser.newPage({
    viewport: { width: 1366, height: 850 },
  });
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
      /gaussian-renderer|pine-chest\.splat|three\.(core|module)|MountedViewport|DiyPreview/.test(url),
    ),
  ).toBe(false);
  await page.goto(base + "/?diyMode=furniture#diy");
  const menu = page.getByRole("navigation", { name: "DIY 设计类型" });
  await menu.getByRole("button", { name: "高斯溅射 DIY" }).click();
  await expect(page.locator(".gs-stage")).toHaveAttribute(
    "data-rendered",
    "true",
    { timeout: 45000 },
  );
  const name = page.getByLabel("作品名称", { exact: true });
  await expect(name).toHaveValue("松木斗柜示例");
  await name.fill("验收高斯斗柜");
  await page.getByLabel("模型高度（米）").fill("1.12");
  await page.getByRole("button", { name: "水平转向 90°" }).click();
  const upload = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === "/api/library/import" &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "保存并加入家具素材库" }).click();
  const response = await upload;
  expect(response.status()).toBe(201);
  expect((await response.json()).dimensions[2]).toBeCloseTo(1.12, 3);
  await expect(page.getByRole("region", { name: "素材库页面" })).toBeVisible();
  await expect(
    page.locator(".library-card").filter({ hasText: "验收高斯斗柜" }).first(),
  ).toBeVisible({ timeout: 20000 });
  const listing = await (
    await page.request.get(base + "/api/library/assets")
  ).json();
  const item = listing.items.find(
    (i) => i.source === "imported" && i.name.includes("验收高斯斗柜"),
  );
  expect(item.placeable).toBe(true);
  const template = await page.request.post(base + "/api/library/placement", {
    data: { id: item.id },
    headers: { Origin: base },
  });
  expect(template.ok()).toBe(true);
  expect((await template.json()).height).toBeCloseTo(1.12, 3);
  await page.goto(base + "/?diyMode=gaussian#diy");
  await page.getByRole("button", { name: "验收高斯斗柜", exact: true }).click();
  await expect(name).toHaveValue("验收高斯斗柜");
  await expect(page.getByLabel("模型高度（米）")).toHaveValue("1.12");
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "导出 SPLAT" }).click();
  const download = await downloaded;
  expect(download.suggestedFilename()).toBe("验收高斯斗柜.splat");
  await page
    .getByLabel("导入高斯文件")
    .setInputFiles({
      name: "bad.splat",
      mimeType: "application/octet-stream",
      buffer: Buffer.alloc(31),
    });
  await expect(
    page.getByRole("alert").filter({ hasText: "文件长度无效" }),
  ).toBeVisible();
  await expect(name).toHaveValue("验收高斯斗柜");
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
    if (margin)
      await expect(page.getByText(/已根据 12 个视角生成/)).toBeVisible({
        timeout: 30000,
      });
    else
      await expect(
        page.getByRole("alert").filter({ hasText: "主体碰到画面边缘" }),
      ).toBeVisible();
  }
  expect(errors).toEqual([]);
  console.log(
    "高斯工作台通过：按需加载、尺寸和朝向、真实 GLB 入库与放置模板、刷新重开、SPLAT 导出和错误文件恢复。",
  );
} finally {
  await browser.close();
}

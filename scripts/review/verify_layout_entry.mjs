import { launchReviewBrowser, openInspector } from "./browser.mjs";
import { expect } from "@playwright/test";
import { mkdir, writeFile, readFile } from "node:fs/promises";

const showcase = JSON.parse(
  await readFile(
    new URL("../../frontend/src/showcase.json", import.meta.url),
    "utf8",
  ),
);

const id = process.argv[2];
if (!/^[a-f0-9]{32}$/.test(id || "")) throw Error("请提供成功任务 ID。");
const base = process.env.STUDIO_BASE_URL || "http://127.0.0.1:5173";
const output = "data/visual-review/layout-entry";
await mkdir(output, { recursive: true });
const browser = await launchReviewBrowser();
const errors = [],
  checks = [];
try {
  const page = await browser.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(
    (jobId) => localStorage.setItem("habitat-job", jobId),
    id,
  );
  const sourceUrl = `${base}/api/jobs/${id}/artifacts/layout.json`;
  const original = await (await page.request.get(sourceUrl)).text();
  for (const width of [1440, 800, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${base}/?project=${id}#workspace`, {
      waitUntil: "domcontentloaded",
    });
    const entry = page.getByRole("button", {
      name: "编辑布局",
      exact: true,
    });
    await expect(entry).toBeVisible();
    await expect(entry).toHaveCount(1);
    expect(
      await entry
        .locator("span")
        .evaluate((el) => getComputedStyle(el).fontSize),
    ).not.toBe("0px");
    const bounds = await entry.boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(64);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    if (width > 1000) {
      await openInspector(page, "外观");
      await expect(entry).toBeVisible();
      await page
        .getByRole("button", { name: "收起设置面板", exact: true })
        .click();
    }
    if (width === 1440 || width === 390) {
      await expect(page.locator("#viewport canvas")).toHaveAttribute(
        "data-model-url",
        `/api/jobs/${id}/artifacts/model.glb`,
        { timeout: 30000 },
      );
      await page.screenshot({ path: `${output}/${width}.png` });
    }
    await entry.focus();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("application", { name: "人工设计平面图" }),
    ).toBeVisible({ timeout: 30000 });
    await expect(entry).toBeHidden();
    await page.locator(".editor-return").click();
    await expect(entry).toBeVisible();
    await page.getByRole("button", { name: "原始户型", exact: true }).click();
    await entry.click();
    await expect(
      page.getByRole("application", { name: "人工设计平面图" }),
    ).toBeVisible();
    await page.locator(".editor-return").click();
    checks.push(
      `${width}px：顶部文字入口可见，无横向溢出，键盘与鼠标均可直接进入并返回`,
    );
  }
  expect(await (await page.request.get(sourceUrl)).text()).toBe(original);
  await page.getByRole("button", { name: "我的方案" }).click();
  await page.getByRole("button", { name: "探索示例空间", exact: true }).click();
  await expect
    .poll(
      async () => {
        const url = await page
          .locator("#viewport canvas")
          .getAttribute("data-model-url");
        return url?.split("?")[0];
      },
      { timeout: 30000 },
    )
    .toBe(showcase.model_url);
  await expect(
    page.getByRole("button", { name: "编辑布局", exact: true }),
  ).toHaveCount(0);
  checks.push("示例模型不展示无效编辑入口，已有任务的布局数据保持不变");
  for (const query of ["project=sample&tab=source", `project=${id}&tab=review`]) {
    await page.goto(`${base}/?${query}#workspace`);
    await expect(page.getByRole("button", { name: "设计预览", exact: true }))
      .toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#viewport canvas")).toBeVisible({ timeout: 30000 });
    await expect.poll(() => new URL(page.url()).searchParams.get("tab")).toBe("design");
  }
  checks.push("示例空间的旧户型链接、已完成方案的旧审核链接均恢复到设计预览");
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${base}/?project=${id}&tab=source#workspace`);
  const inspector = page.locator(".inspector-content");
  await expect(inspector).toHaveAttribute("data-panel", "task");
  await page.locator(".source-toolbar .image-compare-trigger").click();
  const comparison = page.getByRole("dialog", { name: "原图与平面成果对照" });
  await expect(comparison).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(comparison).toBeHidden();
  await expect(inspector).toBeVisible();
  await page.getByRole("button", { name: "设计预览", exact: true }).click();
  await expect(inspector).toHaveAttribute("data-panel", "rooms");
  checks.push("原始户型显示任务信息，关闭对照保留侧栏，回到三维后自动恢复房间面板");
  await page.route("**/api/drafts/**", (route) =>
    route.fulfill({ json: { document: null, revision: 0 } }),
  );
  await page.goto(`${base}/?project=${id}&roamView=white#roam`);
  await page.getByRole("button", { name: "调整布局", exact: true }).click();
  const returnButton = page.locator(".editor-return");
  await expect(returnButton).toHaveText("返回漫游", { timeout: 30000 });
  const menu = page.getByRole("button", { name: "我的方案", exact: true });
  await menu.click();
  await expect(page.getByRole("button", { name: "关闭我的方案" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await page.getByRole("button", { name: "打开效果图" }).click();
  await expect(page).toHaveURL(/#effects$/);
  await page.goBack();
  await expect(returnButton).toBeVisible({ timeout: 30000 });
  await expect(returnButton).toHaveText("返回漫游");
  await returnButton.click();
  await expect(page).toHaveURL(/#roam$/);
  checks.push("漫游编辑途中打开方案抽屉、切换效果图并后退，仍可直接返回漫游");
  expect(errors).toEqual([]);
  await writeFile(
    `${output}/report.json`,
    JSON.stringify({ checks, errors }, null, 2),
  );
  console.log(JSON.stringify({ checks, errors }, null, 2));
} finally {
  await browser.close();
}

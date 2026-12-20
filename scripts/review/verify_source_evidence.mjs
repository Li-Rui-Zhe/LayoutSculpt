import { expect } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { launchReviewBrowser } from "./browser.mjs";

const base = process.env.REVIEW_URL;
if (!base)
  throw new Error(
    "请通过 node scripts/prelaunch.mjs --source-evidence 启动隔离验收",
  );
const output = "data/visual-review/source-evidence";
await mkdir(output, { recursive: true });
const browser = await launchReviewBrowser();
const checks = [],
  errors = [];
async function start(page, manual) {
  await page.goto(base + "/#new-model");
  await expect(page.locator('[name="recognition-mode"], #furniture-mode, .review-option')).toHaveCount(0);
  const choice = page.getByRole("radio", {
    name: "先核对平面图",
    exact: true,
  });
  await expect(choice).not.toBeChecked();
  if (manual) await choice.check();
  await page.getByRole("button", { name: /使用示例户型/ }).click();
  const submitted = page.waitForResponse(
    (r) => r.url().endsWith("/api/jobs") && r.request().method() === "POST",
  );
  await page.getByRole("button", {
    name: manual ? "开始识别户型" : "生成 3D 模型",
    exact: true,
  }).click();
  return (await submitted).json();
}

try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  });
  page.on("pageerror", (e) => errors.push(e.message));
  let confirmations = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/confirm-structure")) confirmations++;
  });
  const job = await start(page, true);
  expect(job.options.recognition_mode).toBe("precise");
  expect(job.options.collaboration).toBe(true);
  expect(job.options.furniture_mode).toBe("library");
  const review = page.locator(".structure-review");
  await expect(review).toBeVisible({ timeout: 30000 });
  await expect(review).toContainText("平面图包含估算");
  const paused = await (
    await page.request.get(`${base}/api/jobs/${job.id}`)
  ).json();
  expect(paused.status).toBe("awaiting_review");
  expect(paused.result.ai_review.status).toBe("estimated");
  await expect(
    review.getByRole("button", { name: "原图叠加", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const overlay = page.getByRole("region", { name: "原图叠加对照" });
  await expect(
    overlay.getByRole("img", { name: "原图上的识别墙线和对照位置" }),
  ).toBeVisible();
  const metadata = await (
    await page.request.get(base + paused.result.source_alignment_url)
  ).json();
  expect(
    metadata.findings.some((f) => f.code === "opening_mismatch" && f.blocking),
  ).toBe(true);
  await expect(
    overlay
      .getByRole("listitem")
      .filter({ hasText: "原图此处标为窗，当前结构识别为门" }),
  ).toBeVisible();
  expect(
    Number(await overlay.locator("svg line").first().getAttribute("x1")),
  ).toBeCloseTo(metadata.origin_px[0]);
  const opacity = overlay.getByRole("slider", { name: "识别线透明度" });
  await opacity.focus();
  await opacity.press("Home");
  for (let i = 0; i < 5; i++) await opacity.press("ArrowRight");
  await expect(opacity).toHaveValue("0.25");
  await expect(overlay.locator("svg > g")).toHaveAttribute("opacity", "0.25");
  await overlay.getByRole("checkbox", { name: "显示房间名称" }).check();
  await expect(overlay.locator("svg text")).toHaveCount(1);
  await overlay.scrollIntoViewIfNeeded();
  await page.screenshot({ path: output + "/overlay-desktop.png" });
  checks.push(
    "精细识别分步执行，选择核对后，AI 先处理分歧，再一次展示原图叠加与估算位置",
  );
  checks.push("统一像素映射、透明度调节、房间名称及对照提示正确显示");
  await page.setViewportSize({ width: 390, height: 844 });
  await overlay.scrollIntoViewIfNeeded();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({ path: output + "/overlay-mobile.png" });
  await page.reload();
  await expect(review).toBeVisible();
  await expect(overlay.locator("svg")).toBeVisible();
  checks.push("手机无横向溢出，刷新后候选、定位数据与差异状态均保留");
  await review
    .getByRole("button", { name: "已核对，继续生成", exact: true })
    .click();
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
  expect(final.result.consistency.geometry_verified).toBe(true);
  expect(final.result.consistency.source_reviewed).toBe(true);
  expect(final.result.source_alignment_url).toBeTruthy();
  checks.push("用户确认后才生成真实 GLB，最终成果保留原图定位记录");
  expect(confirmations).toBe(1);
  await page.close();

  const automatic = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  });
  automatic.on("pageerror", (e) => errors.push(e.message));
  let automaticConfirmations = 0;
  automatic.on("request", (request) => {
    if (request.url().endsWith("/confirm-structure")) automaticConfirmations++;
  });
  const direct = await start(automatic, false);
  await expect
    .poll(
      async () => {
        const current = await (
          await automatic.request.get(`${base}/api/jobs/${direct.id}`)
        ).json();
        return current.status;
      },
      { timeout: 120000 },
    )
    .toBe("succeeded");
  const delivered = await (
    await automatic.request.get(`${base}/api/jobs/${direct.id}`)
  ).json();
  expect(delivered.result.ai_review.status).toBe("estimated");
  expect(delivered.result.consistency.source_reviewed).toBe(false);
  expect(delivered.result.consistency.geometry_verified).toBe(true);
  const sourceTab = automatic.getByRole("button", {
    name: "原始户型",
    exact: true,
  });
  await sourceTab.click();
  const sourcePage = automatic.locator(".source-page");
  await expect(sourcePage.locator(".source-image img")).toBeVisible();
  await expect(sourcePage.getByRole("slider")).toHaveCount(0);
  await sourcePage.getByRole("button", { name: "原图叠加" }).click();
  await expect(
    sourcePage.getByRole("img", { name: "原图上的识别墙线和对照位置" }),
  ).toBeVisible();
  await sourcePage.getByRole("button", { name: "只看原图" }).click();
  await expect(sourcePage.locator(".source-image img")).toBeVisible();
  checks.push("自动交付后可随时切换原图与成品结构叠加");
  const incomplete = structuredClone(delivered);
  incomplete.result.ai_review.status = "incomplete";
  incomplete.updated_at = "2099-01-01T00:00:00Z";
  await automatic.route(`**/api/jobs/${direct.id}`, (route) =>
    route.fulfill({ json: incomplete }),
  );
  await automatic.reload();
  await automatic.getByRole("button", { name: "设计预览", exact: true }).click();
  const checkSource = automatic.getByRole("button", { name: "核对原图", exact: true });
  await expect(checkSource).toBeVisible();
  await automatic.setViewportSize({ width: 390, height: 844 });
  await expect(checkSource).toBeInViewport();
  await checkSource.click();
  await expect(sourcePage.getByRole("slider")).toBeVisible();
  await expect(checkSource).toHaveCount(0);
  checks.push("自动交付但复核未完成时，手机端可从提示直接打开原图叠加");
  expect(automaticConfirmations).toBe(0);
  await automatic.close();
  checks.push("同一处门窗分歧，手动核对只确认一次，默认零次确认交付真实模型");
  const old = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  });
  old.on("pageerror", (e) => errors.push(e.message));
  await old.route("**/api/health", (route) =>
    route.fulfill({
      json: {
        status: "ok",
        codex: { connected: true },
        capabilities: ["custom_style"],
        furniture_library: { available: true },
      },
    }),
  );
  await old.goto(base + "/#new-model");
  await old.locator("summary").filter({ hasText: "高级设置" }).click();
  await old.getByRole("button", { name: /使用示例户型/ }).click();
  await expect(old.getByText(/当前服务仅支持整图识别/)).toBeVisible();
  const submitted = old.waitForResponse(
    (response) => response.url().endsWith("/api/jobs") && response.request().method() === "POST",
  );
  await old.getByRole("button", { name: "生成 3D 模型", exact: true }).click();
  const fast = await submitted;
  expect(fast.status()).toBe(201);
  expect((await fast.json()).options.recognition_mode).toBe("fast");
  checks.push("仅支持快速识别时自动降级，直接提交可用模式");
  expect(errors).toEqual([]);
  await writeFile(
    output + "/report.json",
    JSON.stringify({ checks, errors }, null, 2),
  );
  console.log(JSON.stringify({ checks, errors }));
} finally {
  await browser.close();
}

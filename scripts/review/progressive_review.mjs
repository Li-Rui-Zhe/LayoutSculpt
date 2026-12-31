import { expect } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { launchReviewBrowser } from "./browser.mjs";

const base = process.env.REVIEW_URL;
if (!base) throw new Error("请通过 test:prelaunch 使用独立验收服务");
export async function reviewProgressive(releasePlanning) {
  const output = "data/visual-review/progressive";
  await mkdir(output, { recursive: true });
  const browser = await launchReviewBrowser();
  const errors = [],
    checks = [];
  const page = await browser.newPage({
    locale: "zh-CN",
    viewport: { width: 1440, height: 960 },
  });
  const requests = [];
  page.on("request", (request) => {
    if (request.method() === "GET") requests.push(new URL(request.url()));
  });
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await page.goto(base);
    await page
      .getByRole("button", { name: "新建方案", exact: true })
      .first()
      .click();
    await expect(page.getByLabel("家具方案")).not.toBeVisible();
    await expect(
      page.getByRole("radio", {
        name: "自动生成",
        exact: true,
      }),
    ).toBeChecked();
    await page.getByRole("button", { name: /使用示例户型/ }).click();
    await page.getByLabel("任务名称").fill("渐进生成验收");
    const submitted = page.waitForResponse(
      (r) => r.url() === `${base}/api/jobs` && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "生成 3D 模型" }).click();
    const created = await (await submitted).json();
    expect(created.options.review_mode).toBe("preview");
    await expect(page.locator("#viewport canvas")).toHaveAttribute(
      "data-model-url",
      /\/preview\/model.glb/,
      { timeout: 120000 },
    );
    await expect(page.locator(".initial-preview-status")).toBeVisible();
    await expect(page.locator(".initial-preview-status")).toContainText(
      "尚未人工核对",
    );
    await expect(page.locator(".generation-chip")).toContainText("生成中");
    await expect(
      page.locator(".canvas-loading[data-finishing=true]"),
    ).toHaveCount(0);
    await page.screenshot({ path: `${output}/initial.png` });
    await releasePlanning();
    await expect(page.locator("#viewport canvas")).toHaveAttribute(
      "data-model-url",
      /\/artifacts\/model.glb/,
      { timeout: 120000 },
    );
    await expect(page.locator(".generation-chip.is-complete")).toContainText(
      "设计生成完成",
    );
    await expect(page.locator(".initial-preview-status")).toHaveCount(0);
    const path = "/api/jobs/" + created.id;
    const details = requests.filter((url) => url.pathname === path);
    const history = requests.filter(
      (url) => url.pathname === path + "/timeline",
    );
    const streams = requests.filter((url) => url.pathname === path + "/events");
    expect(details.length).toBeLessThanOrEqual(1);
    expect(history).toHaveLength(1);
    expect(history[0].searchParams.get("recent")).toBe("true");
    expect(streams.length).toBeGreaterThan(0);
    expect(
      streams.every((url) => url.searchParams.get("compact") === "true"),
    ).toBe(true);
    checks.push(
      "进度历史只读一次，生成期间任务详情请求 " + details.length + " 次",
    );
    const completed = await (
      await page.request.get(`${base}/api/jobs/${created.id}`)
    ).json();
    expect(completed.status).toBe("succeeded");
    expect(completed.result.consistency.source_reviewed).toBe(false);
    await expect(page.locator(".structure-review")).toHaveCount(0);
    checks.push(
      "默认生成显示真实三维初稿，再切换完整家具模型；全程无需人工确认",
    );

    // 仅替换响应，不触碰真实任务；验证同 ID 恢复时页面能重新订阅进度。
    let current = {
      ...completed,
      status: "failed",
      stage: "生成失败",
      stage_code: "failed",
      updated_at: new Date(Date.now() + 60000).toISOString(),
      error: "AI 服务登录失效，请检查接入。",
      result: { failure: { code: "authentication" } },
    };
    let continued = 0;
    await page.route(`**/api/jobs/${created.id}`, (route) =>
      route.fulfill({ json: current }),
    );
    await page.route("**/api/jobs/page*", (route) =>
      route.fulfill({
        json: { items: [current], cursor: "test", before: null },
      }),
    );
    await page.route("**/api/jobs/changes*", (route) =>
      route.fulfill({ json: { items: [current], cursor: "test" } }),
    );
    let publishRevision;
    const revised = new Promise((resolve) => {
      publishRevision = resolve;
    });
    await page.route(`**/api/jobs/${created.id}/events*`, async (route) => {
      await revised;
      const event = {
        id: 1000000,
        created_at: current.updated_at,
        message: "复核后的初稿已更新",
      };
      await route.fulfill({
        contentType: "text/event-stream",
        body: `data: ${JSON.stringify({ items: [event], job: current })}\n\n`,
      });
    });
    await page.route(`**/api/jobs/${created.id}/continue`, async (route) => {
      expect(route.request().postDataJSON().revision).toBe(current.updated_at);
      continued++;
      current = {
        ...current,
        status: "running",
        stage: "继续布置家具",
        stage_code: "resume",
        error: null,
        result: null,
        updated_at: new Date(Date.now() + 65000).toISOString(),
      };
      await route.fulfill({ json: current });
    });
    await page.goto(`${base}/?project=${created.id}&tab=activity`);
    await expect(
      page.getByRole("button", { name: "检查 AI 接入", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "继续生成", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "取消本次生成", exact: true }),
    ).toBeVisible();
    expect(continued).toBe(1);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(new URL(page.url()).searchParams.get("project")).toBe(created.id);
    checks.push(
      "失败后无需选模型，点击继续仍为同一任务，进度区恢复；登录错误提供接入入口",
    );
    const preview = (version) => ({
      ...current,
      stage: "规划家具布置",
      stage_code: "plan_furniture",
      progress: 58,
      updated_at: new Date(Date.now() + 70000 + version * 1000).toISOString(),
      result: {
        preview: {
          model_url: `${completed.result.model_url}?v=${version}`,
          under_review: version === 1,
        },
      },
    });
    current = preview(1);
    await page.reload();
    await expect(page.locator(".initial-preview-status")).toContainText(
      "正在布置家具并生成模型",
    );
    await page.locator(".initial-preview-status").getByText("查看进展").click();
    await expect(page.locator(".activity-page")).toBeVisible();
    current = preview(2);
    publishRevision();
    await expect(page.locator(".activity-list")).toContainText("复核后的初稿已更新");
    await expect(page).toHaveURL(/tab=activity/);
    checks.push("查看进展时，复核更新初稿仍保留当前页面");
    await page.setViewportSize({ width: 390, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    expect(errors).toEqual([]);
    await writeFile(
      `${output}/report.json`,
      JSON.stringify({ checks, errors }, null, 2),
    );
    console.log(JSON.stringify({ checks, errors }, null, 2));
  } finally {
    await browser.close();
  }
}

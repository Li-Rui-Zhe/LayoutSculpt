import { chromium } from "@playwright/test";

export async function developmentUrl(override) {
  // Isolated runs provide their own URL and need no local Vite configuration.
  if (override) return override.replace(/\/+$/, "");
  const { frontendPort } = await import("../frontend-port.mjs");
  return `http://127.0.0.1:${frontendPort}`;
}

export function reviewBrowserOptions(
  platform = process.platform,
  channel = process.env.REVIEW_BROWSER_CHANNEL,
) {
  const selected = channel || (platform === "win32" ? "msedge" : "chromium");
  return {
    headless: true,
    ...(selected === "chromium" ? {} : { channel: selected }),
  };
}

export async function launchReviewBrowser() {
  try {
    return await chromium.launch(reviewBrowserOptions());
  } catch (error) {
    throw new Error(
      "无法启动验收浏览器。Windows 默认使用 Edge；Mac 使用 pnpm exec playwright install chromium 安装测试浏览器。可用 REVIEW_BROWSER_CHANNEL 指定浏览器。",
      { cause: error },
    );
  }
}

export async function openInspector(page, section) {
  const inspector = page.locator(".inspector");
  if (!(await inspector.isVisible())) {
    await page.getByRole("button", { name: "方案面板", exact: true }).click();
  }
  await inspector.getByRole("button", { name: section, exact: true }).click();
}

export async function selectEnvironment(page, preset) {
  const toolbar = page.locator(".canvas-toolbar");
  await toolbar.locator(".environment-trigger").click();
  await toolbar.locator(".environment-" + preset).click();
}

export async function isolateReviewDrafts(page) {
  const drafts = new Map();
  await page.route("**/api/drafts/**", (route) => {
    const request = route.request();
    const key = decodeURIComponent(new URL(request.url()).pathname);
    const draft = drafts.get(key) || { document: null, revision: 0 };
    if (request.method() === "POST") {
      const { document, revision } = request.postDataJSON();
      if (revision !== draft.revision)
        return route.fulfill({ status: 409, json: { error_code: "draftConflict" } });
      drafts.set(key, {
        document,
        revision: revision + 1,
        updated_at: new Date().toISOString(),
      });
    }
    return route.fulfill({ json: drafts.get(key) || draft });
  });
}

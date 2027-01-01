// Exercises settings persistence with synthetic credentials; never writes to the real service.
import { expect } from "@playwright/test";
import { developmentUrl, launchReviewBrowser } from "./browser.mjs";
import { mkdir, writeFile } from "node:fs/promises";

const base = await developmentUrl(process.env.STUDIO_BASE_URL);
const output = "data/visual-review/ai-settings";
await mkdir(output, { recursive: true });
const browser = await launchReviewBrowser();
const errors = [],
  checks = [],
  blockedWrites = [];
let state = {
  revision: 1,
  default_provider: "deepseek",
  warning: null,
  deepseek: {
    configured: true,
    default_model: "example-flash",
    key_hint: "•••• DEMO",
    key_storage: "本机加密存储",
  },
  codex: {
    available: true,
    system_available: true,
    managed: false,
    environment: "shared",
    connected: true,
    default_model: "local-choice",
    runtime: null,
  },
};
let failCatalog = false;
let cliFailure = null;
let installJob = null;
let omitSelected = false;
let forceConflict = false;
let modelTestCount = 0;
const lens = {
  version: "v0.2.0",
  download_url:
    "https://github.com/Li-Rui-Zhe/LayoutLens/releases/download/v0.2.0/LayoutLens.onnx",
  size: 97740255,
  auto_install: true,
  status: "network",
  message: "下载失败，可能是网络或代理连接异常，请检查后重试。",
};
const catalog = (provider) => {
  const value = {
    provider,
    configured_default: true,
    default_model:
      provider === "deepseek"
        ? `deepseek::${state.deepseek.default_model}`
        : "local-choice",
    items:
      provider === "deepseek"
        ? [
            {
              id: "deepseek::example-flash",
              name: "Example Flash",
              supports_image: false,
              available: true,
              efforts: [],
            },
            {
              id: "deepseek::example-pro",
              name: "Example Pro",
              supports_image: true,
              available: true,
              efforts: [],
            },
          ]
        : [
            {
              id: "local-choice",
              name: "Local Choice",
              supports_image: true,
              available: true,
              efforts: [],
            },
          ],
  };
  if (omitSelected && provider === "deepseek") {
    value.items = value.items.filter(
      (item) => item.id !== "deepseek::example-pro",
    );
    value.default_model = "deepseek::example-flash";
  }
  return value;
};
try {
  const page = await browser.newPage({
    viewport: { width: 1600, height: 1100 },
  });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/api/**", async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      path = url.pathname,
      method = request.method();
    const fulfill = (json) => route.fulfill({ json });
    if (path === "/api/client-access")
      return fulfill({
        application: "layoutsculpt",
        protocol: 1,
        origin: new URL(base).origin,
        write_allowed: true,
      });
    if (path === "/api/ai/settings" && method === "GET") return fulfill(state);
    if (path === "/api/ai/layoutlens" && method === "GET") return fulfill(lens);
    if (path === "/api/ai/layoutlens/install" && method === "POST") {
      lens.status = "ready";
      lens.message = "已就绪";
      return fulfill(lens);
    }
    if (path === "/api/ai/codex/install" && method === "POST") {
      expect(request.postDataJSON()).toEqual({ action: "isolated" });
      expect(installJob).toBeNull();
      installJob = { id: "test-setup", status: "running", action: "isolated" };
      return fulfill({ managed: false, job: installJob });
    }
    if (path === "/api/ai/codex/installation" && method === "GET") {
      if (installJob) {
        installJob.status = "succeeded";
        state.codex = { ...state.codex, managed: true, available: true,
          environment: "isolated", runtime: { status: "error", code: "authentication", connected: false } };
      }
      return fulfill({ managed: state.codex.managed, environment: state.codex.environment,
        job: installJob, diagnostics: state.codex.runtime });
    }
    if (path === "/api/ai/codex/check" && cliFailure)
      return fulfill({ diagnostics: { status: "error", code: cliFailure, connected: false } });
    if (path === "/api/models" && cliFailure && url.searchParams.get("provider") === "codex")
      return route.fulfill({ status: 503, json: { error_code: "modelsFailed" } });
    if (path === "/api/models" || (path === "/api/ai/test" && failCatalog)) {
      if (failCatalog)
        return route.fulfill({
          status: 503,
          json: { detail: "测试：模型目录暂时不可用" },
        });
      return fulfill(
        catalog(url.searchParams.get("provider") || state.default_provider),
      );
    }
    if (path === "/api/ai/test")
      return fulfill({
        provider: request.postDataJSON().provider,
        catalog: catalog(request.postDataJSON().provider),
      });
    if (path === "/api/ai/deepseek/test-model") {
      expect(request.postDataJSON()).toEqual({
        provider: "deepseek",
        model: "deepseek::example-pro",
      });
      modelTestCount++;
      if (modelTestCount === 1)
        return route.fulfill({
          status: 503,
          json: { detail: "DeepSeek 账户余额不足" },
        });
      return fulfill({ model: "deepseek::example-pro" });
    }
    if (path === "/api/ai/settings" && method === "POST") {
      const body = request.postDataJSON();
      if (forceConflict) {
        forceConflict = false;
        state = structuredClone(state);
        state.revision++;
        state.deepseek.default_model = "example-flash";
        return route.fulfill({
          status: 409,
          json: { detail: "连接设置已在其他页面更新" },
        });
      }
      expect(body.revision).toBe(state.revision);
      state = structuredClone(state);
      state.revision++;
      if (body.remove_key) {
        state.default_provider = "codex";
        state.deepseek = {
          ...state.deepseek,
          configured: false,
          key_hint: null,
          default_model: null,
        };
      } else {
        state.default_provider = body.provider;
        state[body.provider].default_model = (
          body.model || catalog(body.provider).default_model
        ).replace(/^deepseek::/, "");
        if (body.api_key)
          state.deepseek = {
            ...state.deepseek,
            configured: true,
            key_hint: "•••• NEW1",
          };
      }
      return fulfill({
        ...state,
        catalog: body.remove_key ? null : catalog(body.provider),
      });
    }
    if (path === "/api/jobs" && method === "GET") return fulfill({ items: [] });
    if (path.includes("/drafts/"))
      return fulfill({ document: null, revision: 0, updated_at: null });
    if (path === "/api/ai/codex/login") return fulfill({ status: "idle" });
    if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
      blockedWrites.push(path);
      return route.fulfill({
        status: 409,
        json: { detail: "隔离验收不修改本机数据" },
      });
    }
    return route.continue();
  });
  await page.goto(base + "/#ai");
  const summary = page.getByRole("region", { name: "已保存的 AI 配置" });
  const savedKey = page.locator(".ai-saved-key");
  const picker = page.getByRole("combobox", {
    name: "新任务默认模型",
    exact: true,
  });
  await expect(summary).toBeVisible();
  const panel = page.getByRole("region", { name: "LayoutLens 本地户型辅助" });
  await expect(panel).toContainText("网络或代理");
  await expect(
    panel.getByRole("link", { name: "GitHub 下载" }),
  ).toHaveAttribute("href", lens.download_url);
  const retry = panel.getByRole("button", { name: "重试下载" });
  await expect(retry).toBeEnabled();
  await expect(summary.locator(".ai-saved-model")).toHaveText("Example Flash");
  await expect(savedKey).toContainText("已保存");
  await expect(savedKey).toContainText("•••• DEMO");
  await expect(picker).toHaveValue("deepseek::example-flash");
  await expect(
    page.getByLabel("DeepSeek API Key", { exact: true }),
  ).toHaveValue("");
  await page.screenshot({ path: output + "/saved-desktop.png" });
  checks.push("重新进入时显示保存的来源、具体模型、脱敏密钥，并回填模型选择");

  await picker.selectOption("deepseek::example-pro");
  await expect(summary.locator(".ai-saved-model")).toHaveText("Example Flash");
  await expect(page.locator(".ai-unsaved-note")).toContainText("尚未保存");
  await page.getByRole("button", { name: "刷新模型", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "刷新模型", exact: true }),
  ).toBeEnabled();
  await expect(picker).toHaveValue("deepseek::example-pro");
  await expect(summary.locator(".ai-saved-model")).toHaveText("Example Flash");
  const testModel = page.getByRole("button", { name: "测试模型", exact: true });
  const testStatus = page.locator(".ai-model-test-status");
  expect(modelTestCount).toBe(0);
  await testModel.click();
  await expect(testStatus).toContainText("账户余额不足");
  await expect(
    page.getByRole("button", { name: "保存并使用 DeepSeek API" }),
  ).toBeEnabled();
  await testModel.click();
  await expect(testStatus).toContainText("Example Pro 已成功返回文字回复");
  await expect(summary.locator(".ai-saved-model")).toHaveText("Example Flash");
  checks.push(
    "可选模型测试使用待保存的选择，失败仍可保存，重试成功后展示具体模型",
  );
  await page.screenshot({ path: output + "/pending-desktop.png" });
  checks.push(
    "刷新目录与连接测试不会覆盖用户选中的模型，也不会提前改变生效配置",
  );

  await page
    .getByRole("button", { name: "保存并使用 DeepSeek API", exact: true })
    .click();
  await expect(summary.locator(".ai-saved-model")).toHaveText("Example Pro");
  await expect(picker).toHaveValue("deepseek::example-pro");
  await expect(page.locator(".ai-unsaved-note")).toHaveCount(0);
  const result = page.locator(".ai-save-result");
  await expect(result).toContainText(
    "已保存，新任务默认使用 DeepSeek API · Example Pro",
  );
  await expect(
    page.getByRole("button", { name: "已保存 DeepSeek API" }),
  ).toBeVisible();
  const deepseekCard = page
    .locator(".ai-provider-card")
    .filter({ hasText: "DeepSeek API" });
  const codexCard = page
    .locator(".ai-provider-card")
    .filter({ hasText: "Codex" });
  await codexCard.click();
  await expect(result).toHaveCount(0);
  await expect(summary).toContainText("Example Pro");
  await deepseekCard.click();
  await expect(result).toContainText("DeepSeek API · Example Pro");
  await expect(
    page.getByRole("button", { name: "已保存 DeepSeek API" }),
  ).toBeDisabled();
  await picker.selectOption("deepseek::example-flash");
  await expect(result).toHaveCount(0);
  await page.reload();
  await expect(summary.locator(".ai-saved-model")).toHaveText("Example Pro");
  await expect(picker).toHaveValue("deepseek::example-pro");
  await expect(result).toContainText("DeepSeek API · Example Pro");
  checks.push("保存非目录默认模型后，成功响应与重新打开都保持真正保存的模型");

  const input = page.getByLabel("DeepSeek API Key", { exact: true });
  await input.fill("not-a-real-credential-for-browser-test");
  await expect(savedKey).toContainText("•••• DEMO");
  await expect(page.locator(".ai-unsaved-note")).toBeVisible();
  await page
    .getByRole("button", { name: "保存并使用 DeepSeek API", exact: true })
    .click();
  await expect(savedKey).toContainText("•••• NEW1");
  await expect(input).toHaveValue("");
  await expect(page.locator("body")).not.toContainText(
    "not-a-real-credential-for-browser-test",
  );
  checks.push("更换密钥前保留旧标识，保存后更新脱敏标识并清空明文输入");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator(".ai-connections").evaluate((el) => {
    el.scrollTop = 0;
  });
  await summary.scrollIntoViewIfNeeded();
  await page.waitForTimeout(1800);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({ path: output + "/saved-mobile.png" });
  const modelTestPanel = page.getByRole("region", { name: /可选测试/ });
  await expect(modelTestPanel).toBeVisible();
  expect(
    await modelTestPanel.evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
  checks.push("手机能看见保存状态、模型名称和密钥标识，无横向溢出");

  for (const width of [320, 390, 820, 920, 1250]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
  }
  await panel.scrollIntoViewIfNeeded();
  await page.screenshot({ path: output + "/layoutlens-retry.png" });
  await panel.locator("input[type=file]").setInputFiles({
    name: "wrong.onnx",
    mimeType: "application/octet-stream",
    buffer: Buffer.from("invalid"),
  });
  await expect(panel).toContainText("文件大小不符");
  await retry.click();
  await expect(panel).toContainText("已就绪");
  await expect(retry).toHaveCount(0);
  await expect(picker).toHaveValue("deepseek::example-pro");
  checks.push(
    "LayoutLens 在窄屏下无溢出，错误文件被拦截，下载重试成功后保留 AI 配置",
  );

  await page.setViewportSize({ width: 1600, height: 1100 });
  omitSelected = true;
  await page.reload();
  await expect(
    page.getByRole("button", { name: "已保存 DeepSeek API", exact: true }),
  ).toBeDisabled();
  await expect(page.locator(".ai-catalog-error")).toContainText(
    "所选模型已不在列表中",
  );
  await page.getByRole("button", { name: "刷新模型", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "刷新模型", exact: true }),
  ).toBeEnabled();
  await expect(picker).toHaveValue("deepseek::example-pro");
  checks.push(
    "目录中缺少已选模型时保留原选择并提示确认，刷新不会静默改成别的模型",
  );
  omitSelected = false;
  failCatalog = true;
  await page.reload();
  await expect(page.locator(".ai-catalog-error")).toContainText(
    "模型目录暂时不可用",
  );
  await expect(picker).toHaveValue("deepseek::example-pro");
  await expect(savedKey).toContainText("•••• NEW1");
  await expect(summary.locator(".ai-saved-model")).toHaveText("example-pro");
  checks.push("模型目录暂不可用时仍展示保存的模型与密钥，不退回模糊的自动选择");
  failCatalog = false;
  await page.reload();
  await expect(picker).toHaveValue("deepseek::example-pro");
  await picker.selectOption("deepseek::example-flash");
  forceConflict = true;
  await page
    .getByRole("button", { name: "保存并使用 DeepSeek API", exact: true })
    .click();
  await expect(summary).toContainText("上次读取的配置");
  await expect(result).toHaveCount(0);
  await expect(page.locator(".ai-save-error")).toContainText("保存结果待确认");
  failCatalog = true;
  await page.getByRole("button", { name: "刷新模型", exact: true }).click();
  await expect(page.locator(".ai-feedback.error")).toContainText("模型目录暂时不可用");
  await expect(summary).toContainText("上次读取的配置");
  await expect(page.getByRole("button", { name: "保存并使用 DeepSeek API" })).toBeDisabled();
  failCatalog = false;
  await expect(
    page.getByRole("button", { name: "重新读取状态" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "重新读取状态", exact: true }).click();
  await expect(summary.locator(".ai-saved-model")).toHaveText("Example Flash");
  await expect(picker).toHaveValue("deepseek::example-flash");
  checks.push("保存冲突时不把旧快照冒充当前生效配置，重新读取后显示真实配置");
  await page.getByText("密钥管理", { exact: true }).click();
  await page.getByRole("button", { name: "确认移除密钥", exact: true }).click();
  await expect(savedKey).toHaveCount(0);
  await expect(picker).toHaveValue("local-choice");
  checks.push("移除密钥后清除旧标识，切回已保存的 Codex 模型");
  const codexStatus = page.locator(".ai-codex-detected");
  await expect(codexStatus).toContainText("已发现本机 Codex · 待检测");
  for (const [status, label] of [
    ["ready", "Codex 已连接"],
    ["disconnected", "Codex 连接已断开"],
  ]) {
    state.codex.runtime = { status, connected: status === "ready" };
    await page.reload();
    await expect(codexStatus).toContainText(label);
    await expect(summary.locator(".ai-connected-badge")).toHaveCount(
      status === "ready" ? 1 : 0,
    );
    if (status === "ready") {
      await page.screenshot({ path: output + "/codex-connected.png" });
      await picker.selectOption("");
      await page
        .getByRole("button", { name: "保存并使用 Codex", exact: true })
        .click();
      await expect(result).toContainText(
        "已保存，新任务默认使用 Codex · Local Choice",
      );
      await expect(
        page.getByRole("button", { name: "已保存 Codex" }),
      ).toBeVisible();
      await deepseekCard.click();
      await expect(result).toHaveCount(0);
      await codexCard.click();
      await expect(result).toContainText("Codex · Local Choice");
      await page.reload();
      await expect(result).toContainText("Codex · Local Choice");
      await page
        .locator(".ai-save-row")
        .screenshot({ path: output + "/codex-saved.png" });
    }
  }
  checks.push(
    "Codex 待检测、已连接、已断开状态明确，顶部徽标只在检测通过时可见",
  );
  checks.push("DeepSeek 和 Codex 切换回来及刷新后仍显示已保存");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator(".creation-workspace").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await page.getByRole("button", { name: "更多导航" }).click();
  await page.getByRole("button", { name: "使用帮助" }).click();
  await expect(page).toHaveURL(/#help$/);
  await expect(
    page.getByRole("heading", { name: "帮助", exact: true }),
  ).toBeInViewport();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await page.goBack();
  await expect(result).toContainText("Codex · Local Choice");
  checks.push("帮助在工作台内打开，后退还原默认服务与模型");
  state.revision = 0;
  state.codex.runtime = { status: "unchecked" };
  const setup = page.getByRole("button", { name: "准备项目独立环境", exact: true });
  await page.reload();
  await expect(codexStatus).toContainText("Codex 已连接");
  await expect(page.locator(".ai-cli-install")).toHaveCount(0);
  state.codex.available = false;
  await page.reload();
  await expect(setup).toBeEnabled();
  await setup.click();
  await expect(page.getByRole("button", { name: "登录并连接 Codex" })).toBeVisible();
  await expect(page.locator(".ai-cli-install")).toBeHidden();
  await expect(page.getByText("准备项目独立环境", { exact: true })).toHaveCount(0);
  expect(installJob.status).toBe("succeeded");
  installJob = null;
  state.codex = { ...state.codex, managed: false, available: true,
    environment: "shared", runtime: { status: "unchecked" } };
  cliFailure = "incompatible";
  await page.reload();
  await expect(codexStatus).toContainText("版本不兼容");
  await expect(setup).toBeEnabled();
  cliFailure = "authentication";
  await page.reload();
  await expect(page.getByRole("button", { name: "登录并连接 Codex" })).toBeVisible();
  await expect(page.locator(".ai-cli-install")).toHaveCount(0);
  checks.push("首次接入优先使用本机 CLI，仅缺失或不兼容时提示准备独立环境，未登录只提示登录");
  expect(errors).toEqual([]);
  expect(blockedWrites).toEqual([]);
  await writeFile(
    output + "/report.json",
    JSON.stringify(
      {
        checks,
        errors,
        blockedWrites,
        credentials: "synthetic only; no real settings writes",
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ checks, errors, blockedWrites }, null, 2));
} finally {
  await browser.close();
}

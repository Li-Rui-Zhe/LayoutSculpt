import test from "node:test";
import assert from "node:assert/strict";
import { i18n } from "../src/i18n/index.js";
import {
  connectionMessage,
  needsCodexSetup,
  savedModelId,
  readableModelId,
  hasConnectionChanges,
} from "../src/settings/connectionState.js";

test("connection history switches language without rerunning setup", () => {
  const zh = i18n.getFixedT("zh");
  const en = i18n.getFixedT("en");
  const event = {
    message_code: "installDownload",
    message_params: { version: "0.164.0", lng: "zh" },
    message: "fallback",
  };
  assert.match(connectionMessage(event, zh), /正在下载 Codex 0\.164\.0/);
  assert.match(connectionMessage(event, en), /Downloading Codex 0\.164\.0/);
  for (const code of ["codexBusy", "loginTimeout", "lensNetwork", "installDisk"]) {
    const result = { message_code: code, message: "旧消息" };
    assert.match(connectionMessage(result, zh), /\p{Script=Han}/u);
    assert.doesNotMatch(connectionMessage(result, en), /\p{Script=Han}|\{\{/u);
  }
  assert.equal(connectionMessage({ message: "fallback" }, en), "fallback");
});

test("pre-code Codex installation history follows the current language", () => {
  const en = i18n.getFixedT("en");
  const zh = i18n.getFixedT("zh");
  const history = [
    "正在查询 Codex 官方稳定版…",
    "正在下载 Codex 0.180.0，完成后校验软件包…",
    "完整性校验通过，正在解压 Codex…",
    "正在验证 Codex 的版本和连接协议…",
    "更新已准备好，等待当前任务结束后启用；当前任务继续使用原版本。",
    "正在切换本项目使用的 CLI…",
    "正在重新连接 Codex 并读取模型…",
    "Codex CLI 安装与协议验证已完成；请登录后重新检测模型。",
  ];
  const translated = history.map((message) => {
    const record = Object.freeze({ message });
    const text = connectionMessage(record, en);
    assert.ok(text);
    assert.doesNotMatch(text, /\p{Script=Han}|\{\{/u);
    assert.equal(connectionMessage(record, zh), message);
    return text;
  });
  assert.match(translated[1], /Downloading Codex 0\.180\.0/);
  assert.equal(translated.at(-1), en("errors.installLogin"));
  const message = history[0];
  assert.equal(connectionMessage({ message, message_code: "installFailed" }, en), en("errors.installFailed"));
  assert.equal(connectionMessage({ message: message + "!" }, en), message + "!");
});

const settings = {
  default_provider: "deepseek",
  deepseek: { default_model: "example-flash", configured: true },
  codex: { default_model: "local-choice" },
};

test("saved model IDs are restored with their provider identity", () => {
  assert.equal(savedModelId(settings, "deepseek"), "deepseek::example-flash");
  assert.equal(savedModelId(settings, "codex"), "local-choice");
  assert.equal(
    savedModelId(
      { deepseek: { default_model: "deepseek::example-pro" } },
      "deepseek",
    ),
    "deepseek::example-pro",
  );
  assert.equal(savedModelId(null, "codex"), "");
  assert.equal(readableModelId("deepseek::example-pro"), "example-pro");
});

test("pending choices remain distinct from the persisted model and provider", () => {
  assert.equal(
    hasConnectionChanges(settings, "deepseek", "deepseek::example-flash"),
    false,
  );
  assert.equal(
    hasConnectionChanges(settings, "deepseek", "deepseek::example-pro"),
    true,
  );
  assert.equal(hasConnectionChanges(settings, "codex", "local-choice"), true);
  assert.equal(hasConnectionChanges(settings, "deepseek", ""), true);
  assert.equal(settings.deepseek.default_model, "example-flash");
});

test("blank input keeps a saved key while a replacement requires saving", () => {
  assert.equal(
    hasConnectionChanges(
      settings,
      "deepseek",
      "deepseek::example-flash",
      "   ",
    ),
    false,
  );
  assert.equal(
    hasConnectionChanges(
      settings,
      "deepseek",
      "deepseek::example-flash",
      "not-a-real-credential",
    ),
    true,
  );
});

test("仅在缺少 CLI 或协议不兼容时提示准备独立环境", () => {
  assert.equal(needsCodexSetup({ available: false }), true);
  for (const code of ["not_installed", "incompatible"])
    assert.equal(needsCodexSetup({ available: true, runtime: { code } }), true);
  for (const code of [null, "authentication", "timeout", "connection_lost",
    "permission", "version_changed", "model_unavailable", "busy"])
    assert.equal(needsCodexSetup({ available: true, runtime: { code } }), false);
});

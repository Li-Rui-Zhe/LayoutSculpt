import test from "node:test";
import assert from "node:assert/strict";
import { i18n } from "../src/i18n/index.js";
import {
  connectionMessage,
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

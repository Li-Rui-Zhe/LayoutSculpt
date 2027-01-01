import test from "node:test";
import assert from "node:assert/strict";
import { i18n } from "../src/i18n/index.js";
import {
  apiErrorMessage,
  diagnosticList,
  displayApiError,
  generationError,
  responseError,
} from "../src/apiErrors.js";
import { api } from "../src/api.js";

const legacyError =
  "1 validation error for JobOptions style Input should be 'natural', 'cream' or 'modern' [type=literal_error, input_value='custom', input_type=str] For further information visit https://errors.pydantic.dev/2.13/v/literal_error";

test("异常的校验响应不会泄漏堆栈", () => {
  const message = apiErrorMessage(legacyError, 422);
  assert.doesNotMatch(message, /pydantic|JobOptions|literal_error/);
});

test("中文业务错误保留，结构化英文校验错误和缺失字段安全降级", () => {
  assert.equal(
    apiErrorMessage("请填写自定义空间风格", 422),
    "请填写自定义空间风格",
  );
  for (const detail of [
    [{ msg: "Input should be a valid string" }],
    [null],
    [],
    null,
  ]) {
    assert.match(apiErrorMessage(detail, 422), /[\u4e00-\u9fff]/);
  }
});

test("接口请求保留错误状态码和中文提示，不把失败当成功", async (t) => {
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (!url.startsWith("/api/client-access"))
      assert.equal(options.headers.get("Accept-Language"), "en");
    return url.startsWith("/api/client-access")
      ? Response.json({
          application: "layoutsculpt",
          protocol: 1,
          origin: "",
          write_allowed: true,
        })
      : Response.json(
          { detail: "服务文案更改", error_code: "imageSize" },
          { status: 413 },
        );
  });
  await i18n.changeLanguage("en");
  t.after(() => i18n.changeLanguage("zh"));
  await assert.rejects(api("/jobs", { method: "POST" }), (error) => {
    assert.equal(error.status, 413);
    assert.match(error.message, /Images must be 20 MB/);
    assert.equal(
      displayApiError(error, i18n.getFixedT("zh")),
      "图片不能超过 20 MB",
    );
    return true;
  });
});

test("同一校验错误随界面语言切换，旧服务保留可读提示，额外参数不会进入界面", () => {
  const error = Object.assign(new Error("自定义风格描述最多填写 1000 个字符"), {
    code: "string_too_long",
    field: "style_description",
    limit: 1000,
  });
  const en = i18n.getFixedT("en");
  assert.equal(displayApiError(error, i18n.getFixedT("zh")), error.message);
  assert.equal(
    displayApiError(error, en),
    "Use up to 1000 characters for the custom style description.",
  );
  error.field = "private input";
  assert.equal(
    displayApiError(error, en),
    "Use up to 1000 characters for the generation settings.",
  );
  assert.equal(
    displayApiError({ code: "custom_style_required" }, en),
    "Describe your custom interior style.",
  );
  assert.equal(
    displayApiError("请填写自定义空间风格", en),
    "请填写自定义空间风格",
  );
});

test("带语言标记的诊断详情只在对应语言显示，切回仍能看到原始详情", () => {
  const error = responseError(
    {
      error_code: "imageSize",
      detail_language: "zh",
      detail: "图片大小为 25 MB，超过 20 MB 限制。",
    },
    413,
  );
  const render = (lang) => displayApiError(error, i18n.getFixedT(lang));
  assert.match(render("zh"), /25 MB/);
  assert.equal(render("en"), "Images must be 20 MB or smaller.");
  assert.match(render("zh"), /25 MB/);
});

test("多个表单错误保留结构化参数并随语言切换", () => {
  const error = responseError(
    {
      issues: [
        {
          error_code: "string_too_long",
          error_params: { field: "style_description", limit: 15 },
        },
        { error_code: "literal_error", error_params: { field: "style" } },
      ],
    },
    422,
  );
  assert.match(displayApiError(error, i18n.getFixedT("zh")), /15.*选项无效/);
  assert.match(
    displayApiError(error, i18n.getFixedT("en")),
    /15.*Choose a valid/,
  );
});

test("任务失败按错误码切换语言，用户原文不触发模型判断", () => {
  const job = {
    error: "My model is not supported",
    result: { failure: { code: "model_unavailable", error_code: "ai_model_unavailable" } },
  };
  const en = i18n.getFixedT("en");
  assert.match(generationError(job, en), /model is unavailable/);
  assert.match(generationError(job, i18n.getFixedT("zh")), /模型不可用/);
  job.result = {
    failure: { code: "input_image_rejected", error_code: "input_severe_blur" },
    input_check: { reason: "severe_blur" },
  };
  assert.match(generationError(job, en), /blurry/);
  assert.equal(generationError({ error: job.error }, en), job.error);
});

test("嵌套诊断和恢复任务在同页切换语言，保留版本与墙体编号", async () => {
  const { eventMessage } = await import("../src/i18n/jobEvents.js");
  const en = i18n.getFixedT("en");
  const zh = i18n.getFixedT("zh");
  const body = {
    error_code: "duplicate_layout_id",
    error_params: {
      label: { error_code: "wall_label", error_params: {} },
      lng: "zh",
    },
  };
  const error = responseError(body, 422);
  assert.equal(displayApiError(error, en), "Wall IDs must be unique.");
  assert.equal(displayApiError(error, zh), "墙体 ID 必须唯一");

  const event = {
    error_code: "continueRecognition",
    error_params: {
      reason: { error_code: "lensInvalid", error_params: { version: "1.2.3" } },
    },
  };
  assert.match(eventMessage(event, en), /checksum.*1\.2\.3.*AI will continue/);
  assert.match(eventMessage(event, zh), /1\.2\.3.*校验值.*继续识别/);
  const failure = {
    code: "unknown",
    error_code: "opening_wall_missing",
    error_params: { wall: "w-1" },
  };
  const job = { result: { failure } };
  assert.match(generationError(job, en), /missing wall w-1/);
  assert.match(generationError(job, zh), /不存在的墙体 w-1/);
  assert.equal(eventMessage({ code: "errors." + failure.error_code, params: failure.error_params }, en), generationError(job, en));
  const model = responseError({
    error_code: "codexUnsupportedModel",
    error_params: { model: "test-model" },
  }, 422);
  assert.match(displayApiError(model, en), /cannot use test-model/);
  assert.match(displayApiError(model, zh), /不支持模型「test-model」/);
});

test("交付页的原图、家具和复核提示可切换语言，保留参数与自定义风格提示", async () => {
  const { jobWarnings } = await import("../src/i18n/jobEvents.js");
  const result = {
    warnings: ["原图", "家具", "复核", "保留我的原话"],
    warnings_entries: [
      { message: "原图", error_code: "source_low_resolution", error_params: { width: 120, height: 90 } },
      { message: "家具", source: "delivery", code: "events.furnishingTimeout" },
      { message: "复核", code: "events.keptWithDifferences", params: { count: 3 } },
      { message: "保留我的原话" },
    ],
    delivery_notice_code: "furnishingTimeout",
    style_description: "浅色橡木",
  };
  const en = jobWarnings(result, i18n.getFixedT("en"), "en");
  assert.match(en[0], /120×90 pixels/);
  assert.match(en[1], /timed out.*custom style/);
  assert.match(en[2], /plan: 3/);
  assert.equal(en[3], "保留我的原话");
  const zh = jobWarnings(result, i18n.getFixedT("zh"), "zh");
  assert.match(zh[0], /120×90 像素/);
  assert.match(zh[1], /家具规划超时.*自定义风格/);
  assert.match(zh[2], /3 项读图分歧/);
});

test("识别诊断切换语言和调整顺序时保留与系统提示相同的用户原文", () => {
  const record = {
    warnings: ["墙体 ID 必须唯一", "墙体 ID 必须唯一"],
    warnings_entries: [
      { message: "墙体 ID 必须唯一" },
      {
        message: "墙体 ID 必须唯一",
        error_code: "duplicate_layout_id",
        error_params: { label: { error_code: "wall_label" } },
      },
    ],
  };
  assert.deepEqual(diagnosticList(record, "warnings", i18n.getFixedT("en")), [
    "墙体 ID 必须唯一",
    "Wall IDs must be unique.",
  ]);
  assert.deepEqual(diagnosticList(record, "warnings", i18n.getFixedT("zh")), record.warnings);
  record.warnings_entries.reverse();
  assert.deepEqual(diagnosticList(record, "warnings", i18n.getFixedT("en")), [
    "Wall IDs must be unique.",
    "墙体 ID 必须唯一",
  ]);
});

test("缺少详情和旧版校验堆栈的报错随语言切换", () => {
  for (const detail of [undefined, [], legacyError]) {
    const error = responseError({ detail }, 422);
    const en = displayApiError(error, i18n.getFixedT("en"));
    assert.doesNotMatch(en, /\p{Script=Han}|pydantic|undefined/u);
    assert.match(displayApiError(error, i18n.getFixedT("zh")), /\p{Script=Han}/u);
  }
});

test("切换界面语言后重新显示已有草稿错误，无需重复写入", async (t) => {
  const { createDraftSession } = await import("../src/hooks/draftSession.js");
  const states = [];
  const session = createDraftSession(
    "edit:test",
    1,
    async () => { throw responseError({ error_code: "offline" }, 503); },
    (state) => states.push(state),
  );
  t.after(async () => {
    await session.close();
    await i18n.changeLanguage("zh");
  });
  session.schedule({ test: 1 });
  await session.flush();
  const failure = states.at(-1);
  assert.match(failure.error, /\p{Script=Han}/u);
  await i18n.changeLanguage("en");
  assert.doesNotMatch(states[0].message + failure.message + failure.error, /\p{Script=Han}/u);
  assert.equal(states.length, 2);
});

test("已有的自定义材质校验错误可直接切换中英文", async () => {
  const { customMaterial } = await import("../src/materials/custom.js");
  assert.throws(() => customMaterial("invalid"), (error) => {
    for (const lang of ["zh", "en"]) {
      const translate = i18n.getFixedT(lang);
      assert.equal(displayApiError(error, translate), translate("validation.hexColor"));
    }
    return true;
  });
});

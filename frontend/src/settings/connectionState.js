import { displayApiError } from "../apiErrors.js";

import errors from "../../../shared/api-errors.json" with { type: "json" };
import providers from "../../../shared/ai-providers.json" with { type: "json" };
export const providerNames = Object.fromEntries(
  Object.entries(providers).map(([id, spec]) => [id, spec.label]),
);
export const providerOptions = Object.entries(providers);

// Older connection snapshots stored only the rendered Chinese message.
// Match known system text here, never arbitrary project content or CLI output.
const legacyMessages = new Map(
  Object.entries(errors)
    .filter(
      ([code, label]) =>
        /^(install|codex|login|lens)/.test(code) && !label.zh.includes("{{"),
    )
    .map(([code, label]) => [label.zh, code]),
);
const [downloadStart, downloadEnd] =
  errors.installDownload.zh.split("{{version}}");

export function connectionMessage(record, t) {
  if (!record) return "";
  const { message } = record;
  let code = record.message_code;
  let params = record.message_params;
  if (!code && typeof message === "string") {
    code = legacyMessages.get(message);
    if (message.startsWith(downloadStart) && message.endsWith(downloadEnd)) {
      const version = message.slice(downloadStart.length, -downloadEnd.length);
      if (/^\d+\.\d+\.\d+$/.test(version)) {
        code = "installDownload";
        params = { version };
      }
    }
  }
  return displayApiError({ code, error_params: params, message }, t);
}

export function needsCodexSetup(connection, report = connection.runtime) {
  return (
    !connection.available ||
    report?.code === "not_installed" ||
    report?.code === "incompatible"
  );
}

export function savedModelId(settings, provider) {
  const id = settings?.[provider]?.default_model;
  if (!id) return "";
  const prefix = providers[provider]?.prefix || "";
  return id.startsWith(prefix) ? id : prefix + id;
}

export function readableModelId(id) {
  const prefix = providerOptions.find(
    ([, spec]) => spec.prefix && id?.startsWith(spec.prefix),
  )?.[1].prefix;
  return id?.slice(prefix?.length ?? 0) || "";
}

export function hasConnectionChanges(settings, provider, model, key = "") {
  return Boolean(
    settings &&
    (provider !== settings.default_provider ||
      model !== savedModelId(settings, provider) ||
      key.trim()),
  );
}

export function modelProvider(model) {
  if (!model) return "";
  const index = model.indexOf("::");
  const prefix = index < 0 ? "" : model.slice(0, index + 2);
  return providerOptions.find(([, spec]) => spec.prefix === prefix)?.[0] ?? "";
}

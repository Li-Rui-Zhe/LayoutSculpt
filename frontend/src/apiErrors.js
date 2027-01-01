import { i18n } from "./i18n/index.js";
import errors from "../../shared/api-errors.json" with { type: "json" };
import generationFields from "../../shared/generation-fields.json" with { type: "json" };

function localMessage({ localKey, values }, t) {
  return t(localKey, typeof values === "function" ? values(t) : values);
}

export function localError(localKey, values) {
  const data = { localKey, values };
  return Object.assign(new Error(localMessage(data, i18n.t)), data);
}

// Only interpolate parameters declared in the dictionary. Never pass response
// objects as i18next options or interpret user-supplied labels as keys.
function translatedDiagnostic(code, params, t, depth = 0) {
  if (!Object.hasOwn(errors, code) || depth > 4) return null;
  const values = {};
  for (const [, key] of errors[code].en.matchAll(/{{(\w+)}}/g)) {
    const value = params?.[key];
    if (key === "field") {
      values.field = t(Object.hasOwn(generationFields, value) ? "errors." + value : "errors.parameters");
    } else if (key === "limit" && !Number.isSafeInteger(value)) {
      return null;
    } else if (typeof value === "string" || Number.isFinite(value)) {
      values[key] = value;
    } else if (value?.error_code) {
      const nested = translatedDiagnostic(value.error_code, value.error_params, t, depth + 1);
      if (!nested) return null;
      values[key] = nested.res;
    } else {
      return null;
    }
  }
  return t("errors." + code, { replace: values, returnDetails: true });
}

export function displayApiError(error, t) {
  if (!error) return "";
  if (typeof error === "string") return error;
  if (error.issues?.length)
    return error.issues.map((issue) => displayApiError(issue, t)).join(" ");
  if (error.localKey) return localMessage(error, t);
  const code = error.error_code || error.code;
  if (!Object.hasOwn(errors, code)) return error.message || error.error;
  const translation = translatedDiagnostic(code, error.error_params ?? error, t);
  if (!translation) return t("utility.checkYourEntriesAndTryAgain");
  return error.detail && error.detailLanguage === translation.usedLng
    ? error.detail
    : translation.res;
}

function fallbackMessage(detail, status) {
  if (typeof detail === "string" && detail.length > 0) {
    if (/errors\.pydantic\.dev|\[type=\w+.*input_value=/s.test(detail))
      return { localKey: "utility.checkYourEntriesAndTryAgain" };
    return null;
  }
  return { localKey: "utility.requestFailedCheckThatTheLocal", values: { status } };
}

export function apiErrorMessage(detail, status) {
  const fallback = fallbackMessage(detail, status);
  return fallback ? localMessage(fallback, i18n.t) : detail;
}

function errorFields(body, status) {
  const fallback = fallbackMessage(body?.detail, status);
  const message = fallback ? localMessage(fallback, i18n.t) : body.detail;
  return {
    ...(!Object.hasOwn(errors, body?.error_code) && fallback),
    code: body?.error_code,
    error_params: body?.error_params,
    detailLanguage: body?.detail_language,
    detail: fallback ? undefined : message,
    message,
  };
}

export function responseError(body, status) {
  const fields = errorFields(body, status);
  const error = Object.assign(new Error(fields.message), fields, { status });
  if (Array.isArray(body?.issues))
    error.issues = body.issues.map((issue) => errorFields(issue, status));
  error.message = displayApiError(error, i18n.t);
  return error;
}

export function diagnosticList(record, key, t, render = displayApiError) {
  const entries = record[key + "_entries"];
  return entries ? entries.map((entry) => render(entry, t)) : record[key];
}

export function generationError(job, t) {
  const cause = job.result?.failure;
  return cause?.error_code ? displayApiError(cause, t) : job.error;
}

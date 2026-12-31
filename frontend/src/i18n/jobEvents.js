import { diagnosticList, displayApiError } from "../apiErrors.js";
import events from "../../../shared/job-events.json" with { type: "json" };
import reviewHints from "../../../shared/review-diagnostics.json" with { type: "json" };
import { deliveryNotice, jobStageLabel } from "../jobStages.js";

export function jobWarnings(result, t, language) {
  return diagnosticList(result, "warnings", t, (entry) => {
    if (entry.source === "delivery" && result.delivery_notice_code)
      return deliveryNotice(result, t, language);
    return eventMessage(entry, t);
  });
}

export function scaleNote(result, t) {
  const basis = result?.scale_basis;
  switch (basis?.method) {
    case "median_read_dimensions":
      return t("events.estimatedScale", { count: basis.anchor_count });
    case "estimated_long_edge_10m":
      return t("events.defaultScale");
    case "estimated_door_width":
      return t("events.doorScale", {
        count: basis.door_count,
        width: basis.assumed_width_m.toFixed(2),
      });
    default:
      return result?.scale_note;
  }
}

export function eventAgent(event, t) {
  return Object.hasOwn(events, event.agent_code)
    ? t("events." + event.agent_code)
    : event.agent;
}

export function eventMessage(event, t) {
  const { code, params = {}, message } = event;
  if (event.error_code) return displayApiError(event, t);
  if (code?.startsWith("errors.")) {
    return displayApiError({
      code: code.slice("errors.".length),
      error_params: params,
      message: message ?? event.error,
    }, t);
  }
  if (!code?.startsWith("events.") || !Object.hasOwn(events, code.slice("events.".length))) {
    return message ?? jobStageLabel(event, t);
  }
  const { count, hint } = params;
  if (hint == null) return t(code, { count });
  if (!Object.hasOwn(reviewHints, hint)) return message;
  return t(code, { hint: t("reviewHints." + hint, { count }) });
}

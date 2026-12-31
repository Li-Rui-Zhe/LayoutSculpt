import stages from "../../shared/job-stages.json" with { type: "json" };
import needs from "../../shared/furniture-needs.json" with { type: "json" };

export function jobStageCode(job) {
  return job?.stage_code;
}

export function jobStageLabel(job, t) {
  const code = jobStageCode(job);
  return Object.hasOwn(stages, code) ? t(`stage.${code}`) : job?.stage;
}

export function furnitureNeedLabel(gap, t) {
  const code = gap.need_code;
  return Object.hasOwn(needs, code) ? t(`need.${code}`) : gap.need;
}

export function deliveryNotice(result, t, language) {
  const code = result.delivery_notice_code;
  if (!code) return result.delivery_notice;
  if (code === "furnishingGaps") {
    const items = result.quality.functional_gaps.map((gap) =>
      t("workspace.gap", {
        room: gap.room_name,
        item: furnitureNeedLabel(gap, t),
      }),
    );
    return t("workspace.furnishingGaps", {
      items: items.join(language === "zh" ? "、" : ", "),
    });
  }
  const notice = t("events." + code, { defaultValue: result.delivery_notice });
  return result.style_description && code !== "noFurnitureFit"
    ? [notice, t("events.styleSaved")].join(language === "zh" ? "" : " ")
    : notice;
}

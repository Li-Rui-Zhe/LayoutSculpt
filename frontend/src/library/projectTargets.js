import { limitText, searchKey } from "../text.js";
import { i18n } from "../i18n/index.js";
import { projectGroups } from "../projects.js";

export function cleanVersionName(name = "") {
  return (
    name
      .replace(/(?: · V\d+)+$/u, "")
      .replace(/\.(png|jpe?g|webp)$/iu, "")
      .trim() || i18n.t("placement.untitledDesign")
  );
}

// 先按完整关系分组，再筛选可用版本，避免中间失败版本打断项目关系。
export function targetGroups(jobs, statuses = ["succeeded"]) {
  return projectGroups(jobs)
    .map((group) => ({
      ...group,
      name: cleanVersionName(group.name),
      versions: group.versions
        .filter((job) => statuses.includes(job.status) && !job.archived)
        .reverse(),
    }))
    .filter((group) => group.versions.length);
}

export function nextDesignName(name, version) {
  const suffix = ` · V${version}`;
  return limitText(cleanVersionName(name), 120 - suffix.length) + suffix;
}

// 过滤列表不改选择值；旧版本被选中时仍保留，避免误存到最新版。
export function visibleTargets(
  groups,
  { query = "", history = false, selected = "" } = {},
) {
  const needle = searchKey(query);
  return groups
    .map((group) => ({
      ...group,
      latestVersionId: group.versions[0]?.id,
      versions: group.versions.filter(
        (job, index) =>
          job.id === selected ||
          ((history || index === 0) &&
            searchKey(
              `${group.name} ${job.name || ""} ${job.id} ${group.id}`,
            ).includes(needle)),
      ),
    }))
    .filter((group) => group.versions.length);
}

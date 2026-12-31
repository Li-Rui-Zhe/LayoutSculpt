import { useTranslation } from "react-i18next";
import { useId, useMemo, useState } from "react";
import {
  targetGroups,
  visibleTargets,
  cleanVersionName,
} from "./projectTargets.js";

export default function ProjectTargetSelect({
  jobs,
  value,
  onChange,
  label,
  caption,
  currentId = "",
  disabled = false,
  allowReview = false,
}) {
  const { t } = useTranslation();
  const selectId = useId();
  const [query, setQuery] = useState("");
  const [history, setHistory] = useState(false);
  const groups = useMemo(
    () =>
      targetGroups(
        jobs,
        allowReview ? ["succeeded", "awaiting_review"] : ["succeeded"],
      ),
    [jobs, allowReview],
  );
  return (
    <div className="project-target-picker">
      {caption && <label htmlFor={selectId}>{caption}</label>}
      {groups.length > 5 && (
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("library.projectSearch")}
          aria-label={t("library.targetSearch")}
          disabled={disabled}
        />
      )}
      <select
        id={selectId}
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">{t("library.chooseTarget")}</option>
        {visibleTargets(groups, { query, history, selected: value }).map(
          (group) => (
            <optgroup
              key={group.id}
              label={`${group.name} · ${group.id.slice(0, 6)}`}
            >
              {group.versions.map((job) => (
                <option key={job.id} value={job.id}>
                  {cleanVersionName(job.name || group.name)} · V{job.version}
                  {job.id === currentId
                    ? t("library.editing")
                    : job.id === group.latestVersionId
                      ? t("library.latest")
                      : ""}
                  {job.updated_at ? ` · ${job.updated_at.slice(0, 10)}` : ""}
                  {` · ${job.id.slice(0, 6)}`}
                  {job.status === "awaiting_review"
                    ? t("library.pendingReview")
                    : ""}
                </option>
              ))}
            </optgroup>
          ),
        )}
      </select>
      {groups.some((group) => group.versions.length > 1) && (
        <label className="project-target-history">
          <input
            type="checkbox"
            checked={history}
            onChange={(event) => setHistory(event.target.checked)}
            disabled={disabled}
          />
          {t("library.versions")}
        </label>
      )}
    </div>
  );
}

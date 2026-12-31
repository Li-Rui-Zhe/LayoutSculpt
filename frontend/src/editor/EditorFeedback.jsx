import { useTranslation } from "react-i18next";
import { useMemo } from "react";
import { roomRepairs } from "./roomRepair.js";
import { problems } from "./geometry.js";
import { deriveOutline, sameArchitecture } from "./autoOutline.js";
import "./editorRecovery.css";
import { DimensionStatus } from "./DimensionCalibration.jsx";
import { Check, AlertTriangle } from "lucide-react";
import {
  applyOpeningHeightFix,
  preparePreviewDocument,
} from "./previewDocument.js";

function RoomConflict({
  issue,
  issues,
  draft,
  disabled,
  locate,
  commitParameter,
}) {
  const { t } = useTranslation();
  const doc = draft.document;
  const choices = useMemo(
    () => roomRepairs(doc, issue, issues),
    [doc, issue, issues],
  );
  const names = doc.layout.rooms;
  return (
    <div className="room-conflict">
      <div>
        <strong>
          {t("editor.overlap", {
            first: names[issue.index].name,
            second: names[issue.otherIndex].name,
          })}
        </strong>
        <small>
          {choices.length
            ? t("editor.overlapOfAboutMAssignIt", {
                area: Number(choices[0].area.toFixed(3)) || "<0.001",
              })
            : t("editor.cannotTrimSafelyUndoTheEdit")}
        </small>
      </div>
      {choices.map(({ next, name, cut }, index) => (
        <button
          key={index}
          type="button"
          disabled={disabled}
          title={t("editor.trimKeepTheBoundaryOf", {
            trimmed: cut,
            kept: name,
          })}
          onClick={() => commitParameter(next)}
        >
          {t("editor.fixAndAssignTo", { name })}
        </button>
      ))}
      {[issue.index, issue.otherIndex].map((index) => (
        <button
          key={index}
          type="button"
          className="room-locate"
          onClick={() => locate("rooms", index)}
        >
          {t("editor.locateRoom", { name: names[index].name })} ↗
        </button>
      ))}
    </div>
  );
}

export function EditorFeedback({
  applyHistory,
  resetDesign,
  editing,
  job,
  draft,
  busy,
  error,
  setError,
  validationOpen,
  setValidationOpen,
  document,
  issues,
  placementWarnings,
  serverCheck,
  hasFeedback,
  detailError,
  feedbackSuggestions,
  adviceCount,
  locate,
  commitParameter,
}) {
  const { t } = useTranslation();
  const rollback = useMemo(() => {
    if (!issues.length) return 0;
    const past = draft.past || [];
    for (let i = past.length - 1; i >= 0; i--) {
      const doc = past[i];
      if (
        !problems(doc).length &&
        (sameArchitecture(doc.layout, draft.base.layout) ||
          !deriveOutline(doc.layout).issue)
      )
        return past.length - i;
    }
    return 0;
  }, [issues, draft.past, draft.base]);
  return (
    <div className="edit-feedback">
      {draft.constraintError && <p role="alert">{draft.constraintError}</p>}
      <DimensionStatus layout={document.layout} />
      <div
        className={`edit-check-summary ${hasFeedback ? "has-problems" : "is-clear"}`}
        role="status"
      >
        {hasFeedback ? <AlertTriangle size={15} /> : <Check size={15} />}
        <p
          title={validationOpen ? undefined : error || draft.storageError || ""}
        >
          {validationOpen && hasFeedback
            ? issues.length
              ? t("editor.layoutIssuesToFixBeforeSaving", {
                  issues: issues.length,
                })
              : error ||
                draft.storageError ||
                t("editor.layoutChecksSuggestionsAllowSaving")
            : error ||
              draft.storageError ||
              (issues.length
                ? t("editor.layoutIssuesToResolveBeforeSaving", {
                    issues: issues.length,
                  })
                : adviceCount
                  ? t("editor.layoutSuggestionsYouCanSave", {
                      suggestions: adviceCount,
                    })
                  : serverCheck.status === "checking"
                    ? t("editor.basicChecksPassedCheckingCollisionsAnd")
                    : serverCheck.status === "done"
                      ? serverCheck.issues.length
                        ? t("editor.designSuggestions", {
                            suggestions: serverCheck.issues.length,
                          })
                        : t("editor.geometryAndAccessChecksPassed")
                      : t("editor.basicChecksPassed"))}
        </p>
        {issues.length > 0 && (rollback || draft.dirty) ? (
          <button
            type="button"
            className="draft-rollback"
            disabled={busy || editing || draft.restoreConflict}
            title={
              rollback
                ? t("editor.undoTheLastStepsRedoAvailable", { steps: rollback })
                : t("editor.revertAllDraftEditsYouCan")
            }
            onClick={() =>
              rollback ? applyHistory(false, rollback) : resetDesign()
            }
          >
            {rollback
              ? t("editor.lastValidLayout")
              : t("editor.restoreOriginalDesign")}
          </button>
        ) : null}
        <button
          type="button"
          aria-label={
            validationOpen
              ? t("editor.hideLayoutIssues")
              : t("editor.viewLayoutIssues")
          }
          aria-expanded={validationOpen && hasFeedback}
          aria-controls={`edit-feedback-${job.id}`}
          disabled={!hasFeedback}
          onClick={() => setValidationOpen((value) => !value)}
        >
          {validationOpen && hasFeedback
            ? t("editor.hideDetails")
            : t("editor.details")}
        </button>
      </div>
      {hasFeedback && validationOpen && (
        <div
          className="edit-issues"
          role="region"
          aria-label={t("editor.layoutCheckDetails")}
          id={`edit-feedback-${job.id}`}
        >
          <div>
            {detailError && <p>{detailError}</p>}
            {draft.storageError && (
              <div>
                <p>{draft.storageError}</p>
                {draft.restoreConflict && (
                  <div>
                    <button onClick={() => draft.resolveRestore(true)}>
                      {t("editor.keepAndSyncLocalEdits")}
                    </button>
                    <button onClick={() => draft.resolveRestore(false)}>
                      {t("editor.useServerDraft")}
                    </button>
                    <small>{t("editor.bothDraftsWillBeBackedUp")}</small>
                  </div>
                )}
                <button
                  onClick={() => {
                    const blob = new Blob(
                      [JSON.stringify(draft.document, null, 2)],
                      { type: "application/json" },
                    );
                    const url = URL.createObjectURL(blob);
                    const a = globalThis.document.createElement("a");
                    a.href = url;
                    a.download = t("editor.designDraftBackupJson");
                    a.click();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                  }}
                >
                  {t("editor.backUpCurrentDraft")}
                </button>
                <button onClick={draft.reload}>
                  {t("editor.loadLatestServerDraft")}
                </button>
              </div>
            )}
            {issues.slice(0, 5).map((issue, index) =>
              issue.code === "room_overlap" ? (
                <RoomConflict
                  key={index}
                  issue={issue}
                  issues={issues}
                  draft={draft}
                  disabled={busy || editing || draft.restoreConflict}
                  locate={locate}
                  commitParameter={commitParameter}
                />
              ) : (
                <button
                  key={index}
                  onClick={() => locate(issue.type, issue.index)}
                >
                  {issue.text} <span>{t("editor.locateLabel")}</span>
                </button>
              ),
            )}
            {preparePreviewDocument(document).adjustments.map((change) => (
              <div
                className="opening-height-fix"
                key={`height-${change.index}`}
              >
                <small>
                  {change.label} {t("editor.isPreviewedAtWallHeightOriginal")}
                </small>
                <button
                  type="button"
                  disabled={busy || change.locked}
                  title={
                    change.locked
                      ? t("editor.unlockThisObjectFirst")
                      : t("editor.correctDimensionsYouCanUndo")
                  }
                  onClick={() => {
                    try {
                      commitParameter(
                        applyOpeningHeightFix(draft.document, change.index),
                      );
                    } catch (e) {
                      setError(e);
                    }
                  }}
                >
                  {t("editor.matchWallHeight", { label: change.label })}
                </button>
              </div>
            ))}
            {issues.length > 5 && (
              <p>
                {t("editor.plus")} {issues.length - 5}{" "}
                {t("editor.moreIssuesChecksContinueAfterEditing")}
              </p>
            )}
            {adviceCount > 0 && (
              <p>{t("editor.theseSuggestionsAllowSavingAnd3")}</p>
            )}
            {placementWarnings.slice(0, 5).map((issue, index) => (
              <button
                key={`advice-${index}`}
                onClick={() => locate(issue.type, issue.index)}
              >
                {t("editor.suggestion", { text: issue.text })}{" "}
                <span>{t("editor.locateLabel")}</span>
              </button>
            ))}
            {placementWarnings.length > 5 && (
              <p>
                {t("editor.plus")} {placementWarnings.length - 5}{" "}
                {t("editor.showerLayoutSuggestions")}
              </p>
            )}
            {feedbackSuggestions.slice(0, 8).map((issue, index) =>
              issue.type && Number.isInteger(issue.index) ? (
                <button
                  key={`server-${index}`}
                  onClick={() => locate(issue.type, issue.index)}
                >
                  {t("editor.suggestion", { text: issue.text })}{" "}
                  <span>{t("editor.locateLabel")}</span>
                </button>
              ) : (
                <p key={`server-${index}`}>
                  {t("editor.suggestion", { text: issue.text })}
                </p>
              ),
            )}
            {feedbackSuggestions.length > 8 && (
              <p>
                {t("editor.plus")} {feedbackSuggestions.length - 8}{" "}
                {t("editor.suggestionsRecheckAfterEditing")}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

import { i18n } from "../i18n/index.js";
export function editorSaveStatus(draft, proposalPreview = false) {
  if (proposalPreview)
    return {
      kind: "preview",
      text: i18n.t("live.previewingSuggestionApplyToSave"),
    };
  const model = draft.dirty
    ? i18n.t("live.value3DUpdatePending")
    : i18n.t("live.matches3DVersion");
  if (draft.storageError)
    return {
      kind: "warning",
      text: i18n.t("live.draftNeedsAttention", { model }),
    };
  if (draft.syncPhase === "saved")
    return { kind: "saved", text: i18n.t("live.draftSavedLocally", { model }) };
  if (draft.syncPhase === "offline")
    return {
      kind: "warning",
      text: i18n.t("live.waitingToReconnect", { model }),
    };
  return { kind: "pending", text: i18n.t("live.savingDraft", { model }) };
}

// 主操作与禁用原因共用，避免按钮写“保存”却没有可保存的修改。
export function editorPrimaryAction({
  draft,
  reviewing,
  returnToRoam,
  busy,
  proposalPreview,
  issues = [],
  name = "",
  drawing,
  pendingDelete,
  openingKind,
  placement,
}) {
  const reason = proposalPreview
    ? i18n.t("live.applyOrLeaveTheSuggestionPreview")
    : placement
      ? i18n.t("live.confirmOrCancelPlacementFirst")
      : drawing
        ? i18n.t("live.finishOrCancelDrawingFirst")
        : pendingDelete
          ? i18n.t("live.confirmOrCancelDeletionFirst")
          : openingKind
            ? i18n.t("live.finishOrCancelOpeningPlacement")
            : (reviewing || draft.dirty) && issues.length
              ? i18n.t("live.resolveLayoutIssuesFirst")
              : !reviewing && draft.dirty && !name.trim()
                ? i18n.t("live.enterAVersionName")
                : "";
  const preview = !reviewing && !draft.dirty;
  return {
    preview,
    disabled: busy || !!reason,
    label: busy
      ? i18n.t("renders.submitting")
      : reason ||
        (reviewing
          ? i18n.t("live.confirmAndContinue")
          : returnToRoam
            ? preview
              ? i18n.t("live.backToTour")
              : i18n.t("live.saveAndReturnToTour")
            : preview
              ? i18n.t("live.view3DResult")
              : i18n.t("live.generateLatest3DVersion")),
    detail:
      reason ||
      (returnToRoam
        ? preview
          ? i18n.t("live.returnToTheCurrentWhiteModel")
          : i18n.t("live.generateANewWhiteModelAnd")
        : reviewing
          ? i18n.t("live.reviewTheStructureAgainstTheOriginal")
          : preview
            ? i18n.t("live.theDesignMatchesThe3D")
            : i18n.t("live.editsSaveAutomaticallyGenerationUpdatesFull")),
  };
}

// 返回完整预览时，默认接着生成当前修改；结构核对的返回不会代替人工确认。
export function editorReturnAction(state) {
  if (state.reviewing)
    return {
      preview: true,
      disabled: !!state.busy,
      label: i18n.t("live.backToLayoutReview"),
      detail: i18n.t("live.keepDraftAndReturnToLayout"),
    };
  const action = editorPrimaryAction(state);
  if (state.returnToRoam) return action;
  return {
    ...action,
    label: state.busy
      ? i18n.t("renders.submitting")
      : state.draft.dirty
        ? i18n.t("live.updateAndPreview")
        : i18n.t("live.backToPreview"),
  };
}

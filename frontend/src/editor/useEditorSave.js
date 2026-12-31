import { i18n } from "../i18n/index.js";
import { useRef, useState } from "react";
import { useProgressGate } from "../components/useProgressGate.js";
import { nextDesignName } from "../library/projectTargets.js";
import { editorPrimaryAction, editorReturnAction } from "./saveStatus.js";

export function useEditorSave({
  job,
  projects,
  draft,
  isActive,
  root,
  onClose,
  onLayoutSaved,
  setError,
  issues,
  drawing,
  pendingDelete,
  openingKind,
  placement,
  proposalPreview,
}) {
  const reviewing = job.status === "awaiting_review";
  const completion = useProgressGate();
  const saveLock = useRef(false);
  const activeNow = useRef(isActive);
  activeNow.current = isActive;
  const [busy, setBusy] = useState(false);
  const [customName, setName] = useState(null);
  const nextVersion =
    Math.max(
      job.version || 1,
      ...(
        projects.groups?.find((g) => g.id === job.projectId)?.versions || []
      ).map((j) => j.version || 1),
    ) + 1;
  const suggestedName = nextDesignName(job.name, nextVersion);
  const name = customName ?? suggestedName;
  const state = {
    returnToRoam: !!onLayoutSaved,
    draft,
    reviewing,
    busy,
    proposalPreview,
    issues,
    name,
    drawing,
    pendingDelete,
    openingKind,
    placement,
  };
  const action = editorPrimaryAction(state);
  const returnAction = editorReturnAction(state);

  function validInputs(message) {
    const invalid = root.current?.querySelector(
      'input:invalid, input[aria-invalid="true"]',
    );
    if (!invalid) return true;
    invalid.focus();
    setError(message);
    return false;
  }

  // 等待进度提示结束后再跳转，避免后台保存抢走当前页面。
  async function canNavigate() {
    return (await completion.finish()) && activeNow.current;
  }

  const save = async () => {
    if (
      saveLock.current ||
      !draft.document ||
      action.disabled ||
      action.preview
    )
      return;
    if (!validInputs(i18n.t("draft.fixHighlightedFieldsBeforeSavingA"))) return;
    saveLock.current = true;
    completion.reset();
    setBusy(true);
    setError("");
    try {
      if (reviewing) {
        await projects.confirmStructure(job.id, {
          layout: draft.document.layout,
          reviewed: true,
          revision: job.result.revision,
        });
        if (await canNavigate()) onClose();
      } else {
        const result = await projects.edit(
          job.id,
          {
            name: name.trim() || i18n.t("draft.manualDesign"),
            ...draft.document,
          },
          { selectResult: false },
        );
        if (await canNavigate()) {
          if (onLayoutSaved)
            onLayoutSaved(result, {
              base: draft.base,
              current: draft.document,
              url: job.result.model_url,
            });
          else projects.select(result);
        }
      }
    } catch (e) {
      setError(e);
    } finally {
      saveLock.current = false;
      setBusy(false);
    }
  };

  function returnToPreview() {
    if (saveLock.current || returnAction.disabled) return;
    if (validInputs(i18n.t("draft.correctTheInputOrPressEsc"))) onClose();
  }

  return {
    busy,
    name,
    setName,
    action,
    returnAction,
    completion,
    save,
    returnToPreview,
  };
}

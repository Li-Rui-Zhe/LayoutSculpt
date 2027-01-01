import { localError } from "../apiErrors.js";
import { useEffect, useRef, useState } from "react";
import { batchFurniture } from "./batch.js";
import { applySceneEdit } from "./sceneEdits.js";
import { followAttachments } from "./attachments.js";
import { lockedChange } from "./objectIdentity.js";
import {
  moveSelection,
  normalizeRotation,
  problems,
  rotateFurniture,
} from "./geometry.js";

export function useEditorTransforms({
  draft,
  selection,
  disabled,
  isActive,
  editorView,
  commitParameter,
  setPreview,
  setError,
}) {
  const { selected, item, locked, multi, select } = selection;
  const [step, setStep] = useState(0.1);
  const rotationDrag = useRef(null);
  const sceneDrag = useRef(null);
  useEffect(() => {
    sceneDrag.current = null;
    rotationDrag.current = null;
    setPreview(null);
  }, [isActive, editorView, setPreview]);

  const rotate = (angle) => {
    if (
      disabled ||
      !item ||
      selected?.type !== "furniture" ||
      locked.includes(`${selected.type}:${selected.index}`)
    )
      return;
    return commitParameter(
      rotateFurniture(draft.document, selected.index, angle),
    );
  };
  const previewRotation = (angle) => {
    if (
      disabled ||
      sceneDrag.current ||
      !item ||
      selected?.type !== "furniture" ||
      item.edit_locked
    )
      return;
    rotationDrag.current ||= {
      document: draft.document,
      index: selected.index,
    };
    const gesture = rotationDrag.current;
    if (
      gesture.document !== draft.document ||
      gesture.index !== selected.index
    ) {
      rotationDrag.current = null;
      setPreview(null);
      return;
    }
    setPreview(rotateFurniture(gesture.document, gesture.index, angle));
  };
  const cancelRotation = () => {
    rotationDrag.current = null;
    setPreview(null);
  };
  const finishRotation = (angle) => {
    const gesture = rotationDrag.current;
    cancelRotation();
    if (
      !gesture ||
      gesture.document !== draft.document ||
      selected?.type !== "furniture" ||
      gesture.index !== selected.index
    )
      return;
    if (
      normalizeRotation(angle) !==
      normalizeRotation(
        gesture.document.furniture.items[gesture.index].rotation,
      )
    )
      rotate(angle);
  };
  const move = (dx, dy) => {
    if (
      item &&
      !disabled &&
      !locked.includes(`${selected.type}:${selected.index}`)
    )
      draft.commit(
        selected.type === "furniture" && multi.length > 1
          ? batchFurniture(
              draft.document,
              multi.filter((i) => !locked.includes(`furniture:${i}`)),
              "move",
              { x: dx, y: dy },
            )
          : moveSelection(draft.document, selected, dx, dy),
      );
  };

  function onGesture(phase, transform, hitSelection) {
    if (phase === "start") {
      const target = hitSelection || selected;
      if (disabled || !target) return false;
      sceneDrag.current = {
        document: draft.document,
        selection: { ...target },
      };
      select(target.type, target.index);
      return true;
    }
    const gesture = sceneDrag.current;
    if (phase === "cancel") {
      sceneDrag.current = null;
      setPreview(null);
      return;
    }
    if (!gesture) return;
    try {
      if (gesture.document !== draft.document)
        throw localError("draft.designUpdatedDragCanceledTryAgain");
      const next = followAttachments(
        gesture.document,
        applySceneEdit(gesture.document, gesture.selection, transform),
      );
      const violation = lockedChange(gesture.document, next);
      if (violation) throw Error(violation);
      if (phase === "preview") {
        setError("");
        setPreview(next);
        return;
      }
      const errors = problems(next);
      if (errors.length) throw Error(errors[0].text);
      draft.commit(next);
      setError("");
    } catch (e) {
      setError(e);
    }
    if (phase === "end") {
      sceneDrag.current = null;
      setPreview(null);
    }
  }

  return {
    move,
    rotate,
    previewRotation,
    finishRotation,
    cancelRotation,
    step,
    setStep,
    sceneDrag,
    onGesture,
  };
}

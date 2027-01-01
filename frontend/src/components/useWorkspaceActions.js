import { useState, useRef } from "react";
import { displayApiError } from "../apiErrors.js";
import { useTranslation } from "react-i18next";

export function useWorkspaceActions(projects, id) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [actionFailure, setActionError] = useState("");
  const actionError = displayApiError(actionFailure, t);
  const [improving, setImproving] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [improvement, setImprovement] = useState("restructure");
  const actionLock = useRef(false);
  const action = async (verb, changes) => {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusy(true);
    setActionError("");
    try {
      await projects[verb](id, changes);
      setImproving(false);
    } catch (e) {
      setActionError(e);
    } finally {
      setBusy(false);
      actionLock.current = false;
    }
  };
  return {
    busy,
    setBusy,
    actionError,
    setActionError,
    improving,
    setImproving,
    retrying,
    setRetrying,
    improvement,
    setImprovement,
    action,
  };
}

import { canRecoverOffline, EDIT_DRAFT_VERSION, readEditDraft } from "./draftCache.js";
import { localError, displayApiError } from "../apiErrors.js";
import { i18n } from "../i18n/index.js";
import { restoreHistory, undoSteps } from "./draftHistory.js";
import { acknowledgeDraft, saveHistory } from "../hooks/historyStorage.js";
import { useEffect, useState, useRef, useMemo } from "react";
import { api } from "../api.js";
import { toDraft, clone, restorableDraft } from "./geometry.js";
import {
  identifyObjects,
  lockedChangeKey,
  designFingerprint,
} from "./objectIdentity.js";
import { fitOutline } from "./autoOutline.js";
import { useDraftSync } from "../hooks/useDraftSync.js";
import { restoreDraft } from "../hooks/restoreDraft.js";
import { sameDraft } from "../hooks/mergeDraft.js";
import { followAttachments } from "./attachments.js";
import { createDraftReconnect } from "../hooks/draftReconnect.js";

export function useEditDraft(jobId, reviewing = false) {
  const key = `habitat-edit:${jobId}${reviewing ? ":structure" : ""}`;
  const [constraintError, setConstraintError] = useState("");
  const [base, setBase] = useState(null),
    [history, setHistory] = useState(null);
  const [error, setError] = useState(""),
    [storageError, setStorageError] = useState("");
  const [revision, setRevision] = useState(0);
  const [serverRevision, setServerRevision] = useState(null);
  const [loadedKey, setLoadedKey] = useState(null);
  const [restoreConflict, setRestoreConflict] = useState(null);
  const [editorId] = useState(() => crypto.randomUUID());
  const syncBase = useRef(null);
  const recoveryState = useRef(null);
  recoveryState.current = { document: history?.present, base, loadedKey };
  const serverKey = `${reviewing ? "structure" : "edit"}:${jobId}`;
  const sync = useDraftSync(
    serverKey,
    history?.present,
    loadedKey === serverKey && !restoreConflict ? serverRevision : null,
    (merged) => setHistory({ past: [], present: merged, future: [] }),
    {
      baseDocument: syncBase.current,
      onSaved: (document, syncedRevision) => {
        syncBase.current = document;
        try {
          acknowledgeDraft(localStorage, key, editorId, {
            baseDocument: document,
            syncedRevision,
          });
        } catch {
          /* 最新编辑仍由下面的本地保存 effect 保留。 */
        }
      },
    },
  );
  useEffect(() => {
    let alive = true;
    setError("");
    setLoadedKey(null);
    setServerRevision(null);
    setRestoreConflict(null);
    Promise.all([
      api(
        `/jobs/${jobId}/artifacts/${reviewing ? "structure" : "layout"}.json`,
      ).catch((error) => {
        if (!canRecoverOffline(error)) throw error;
        // 已打开过的版本可从本地原始基线恢复，断网不必阻断继续编辑。
        try {
          const saved = readEditDraft(localStorage, key);
          if (restorableDraft(saved?.generatedBase)) return saved.generatedBase;
        } catch (cause) {
          if (cause?.code === "draftIncompatible") throw cause;
          /* 原始基线不可用时保留真实读取错误。 */
        }
        throw error;
      }),
      api(`/drafts/${serverKey}`).catch(() => null),
    ])
      .then(([data, server]) => {
        if (!alive) return;
        const original = identifyObjects(toDraft(data), true);
        let local = null;
        try {
          const saved = readEditDraft(localStorage, key);
          if (restorableDraft(saved?.document))
            local = saved;
        } catch (cause) {
          if (cause?.code === "draftIncompatible") throw cause;
          /* 损坏的本地草稿回退至原始数据。 */
        }
        const remote =
          server?.document && restorableDraft(server.document) ? server : null;
        const choice = restoreDraft(local, remote, original);
        let restored = choice.document;
        restored.layout.lights ||= [];
        // 冲突未解决前保留上次共同基线，否则刷新会把服务端修改误判为已同步。
        const localBase = local ? (local.baseDocument ?? null) : original;
        syncBase.current = choice.conflict
          ? localBase
          : (remote?.document ?? localBase);
        if (choice.conflict) setRestoreConflict(remote);
        setLoadedKey(serverKey);
        restored = identifyObjects(restored, true);
        setBase(original);
        setHistory(
          restoreHistory(choice.conflict ? null : local, restored, original),
        );
        setServerRevision(server?.revision ?? null);
        if (!server)
          setStorageError("draft.draftStoredInThisBrowserKeep");
      })
      .catch((e) => {
        if (alive) setError(e);
      });
    return () => {
      alive = false;
    };
  }, [jobId, key, revision, reviewing]);
  useEffect(() => {
    if (loadedKey !== serverKey || serverRevision !== null || restoreConflict)
      return;
    const connection = createDraftReconnect(
      async (signal) => {
        const remote = await api(`/drafts/${serverKey}`, { signal });
        if (remote?.document && !restorableDraft(remote.document))
          throw localError("draft.invalidDraftFormat");
        return remote;
      },
      (remote) => {
        const latest = recoveryState.current;
        if (latest?.loadedKey !== serverKey || !latest.document) return;
        const choice = restoreDraft(
          { document: latest.document, baseDocument: syncBase.current },
          remote,
          latest.base,
        );
        if (choice.conflict) setRestoreConflict(remote);
        else {
          syncBase.current = remote.document || latest.base;
          if (!sameDraft(choice.document, latest.document))
            setHistory({
              past: [],
              present: identifyObjects(choice.document, true),
              future: [],
            });
        }
        setServerRevision(remote.revision);
        setStorageError("");
      },
    );
    const retry = () => {
      void connection.retry();
    };
    const visible = () => {
      if (globalThis.document.visibilityState === "visible") retry();
    };
    retry();
    globalThis.addEventListener?.("online", retry);
    globalThis.document.addEventListener("visibilitychange", visible);
    return () => {
      connection.close();
      globalThis.removeEventListener?.("online", retry);
      globalThis.document.removeEventListener("visibilitychange", visible);
    };
  }, [loadedKey, serverKey, serverRevision, restoreConflict]);
  useEffect(() => {
    if (!history || loadedKey !== serverKey) return;
    try {
      saveHistory(
        localStorage,
        key,
        {
          version: EDIT_DRAFT_VERSION,
          editorId,
          document: history.present,
          baseDocument: syncBase.current,
          generatedBase: base,
        },
        history,
      );
      if (serverRevision !== null) setStorageError("");
    } catch {
      setStorageError("draft.browserStorageFullAutosaveFailedSave");
    }
  }, [
    history?.present,
    editorId,
    base,
    key,
    loadedKey,
    serverKey,
    serverRevision,
    restoreConflict,
  ]);
  const commit = (next, autoFit = true) =>
    setHistory((current) => {
      const changed =
        typeof next === "function" ? next(clone(current.present)) : next;
      let value = identifyObjects(
        autoFit ? fitOutline(current.present, changed) : changed,
      );
      try {
        value = followAttachments(current.present, value);
      } catch (e) {
        setConstraintError(e);
        return current;
      }
      const violation = lockedChangeKey(current.present, value);
      if (violation) {
        setConstraintError({ localKey: violation });
        return current;
      }
      setConstraintError("");
      if (JSON.stringify(value) === JSON.stringify(current.present))
        return current;
      return {
        past: [...current.past, current.present].slice(-60),
        present: value,
        future: [],
      };
    });
  const undo = (steps = 1) => {
    setConstraintError("");
    setHistory((h) => undoSteps(h, steps));
  };
  const redo = () => {
    setConstraintError("");
    setHistory((h) =>
      !h?.future.length
        ? h
        : {
            past: [...h.past, h.present],
            present: h.future.at(-1),
            future: h.future.slice(0, -1),
          },
    );
  };
  const dirty = useMemo(
    () =>
      !!base &&
      !!history?.present &&
      JSON.stringify(designFingerprint(base)) !==
        JSON.stringify(designFingerprint(history.present)),
    [base, history?.present],
  );
  return {
    restoreConflict: !!restoreConflict,
    resolveRestore: (useLocal) => {
      if (!restoreConflict) return;
      try {
        localStorage.setItem(
          `${key}:recovery-backup`,
          JSON.stringify({
            local: history.present,
            remote: restoreConflict.document,
            savedAt: new Date().toISOString(),
          }),
        );
      } catch {
        setStorageError("draft.cannotBackUpConflictingDraftsSave");
        return;
      }
      syncBase.current = restoreConflict.document;
      if (!useLocal)
        setHistory({
          past: [],
          present: identifyObjects(restoreConflict.document, true),
          future: [],
        });
      setServerRevision(restoreConflict.revision);
      setRestoreConflict(null);
    },
    base,
    constraintError: displayApiError(constraintError, i18n.t),
    document: loadedKey === serverKey ? history?.present : null,
    error: displayApiError(error, i18n.t),
    storageError: restoreConflict
      ? i18n.t(storageError || "draft.localChangesConflictWithTheServer")
      : sync.error || (storageError && i18n.t(storageError)),
    syncStatus: sync.message,
    syncPhase: serverRevision === null ? "offline" : sync.phase,
    dirty,
    commit,
    undo,
    redo,
    past: history?.past,
    canUndo: !!history?.past.length,
    canRedo: !!history?.future.length,
    reset: () => commit(clone(base), false),
    reload: () => setRevision((value) => value + 1),
  };
}

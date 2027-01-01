import rules from "../../../shared/space-rules.json" with { type: "json" };
import { displayApiError, localError } from "../apiErrors.js";
import { useTranslation } from "react-i18next";
import { i18n } from "../i18n/index.js";
import { useEffect, useRef, useState, useMemo } from "react";
import { flushSync } from "react-dom";
import { Sparkles, Plus, ArrowLeft, PencilLine } from "lucide-react";
import { api } from "../api.js";
import { furnitureTemplate } from "./templates.js";
import { createDraftReconnect } from "../hooks/draftReconnect.js";
import { acknowledgeDraft, saveHistory } from "../hooks/historyStorage.js";
import { useDraftSync } from "../hooks/useDraftSync.js";
import { writeContext, readContext } from "../hooks/urlContext.js";
import { commitDesign } from "./colors.js";
import { newPart, designBounds, designIssues } from "./design.js";
import {
  draftRecoveryAction,
  restoreDiyHistory,
  sameDesign,
  lockedPartChange,
  reconnectDiyDraft,
} from "./draftRecovery.js";
import "./diy.css";
import { json } from "./diyRequests.js";
import { useDiyAssets, isGenerating } from "./useDiyAssets.js";
import { DiyRequest } from "./DiyRequest.jsx";
import { DiyLibrary } from "./DiyLibrary.jsx";
import { DiyWorkbench } from "./DiyWorkbench.jsx";
import { DiyProperties } from "./DiyProperties.jsx";
import { DiyFooter } from "./DiyFooter.jsx";

export default function DiyStudio({
  onClose,
  onUse,
  onLibrary,
  saveBeforeUse = false,
  closeAfterUse = true,
  initialDesign = null,
  placementSize = null,
  active = true,
  openAssetRequest = null,
  useLabel = i18n.t("diy.placeInCurrentLayout"),
}) {
  const { t } = useTranslation();
  const promptInput = useRef(null);
  const workbench = useRef(null);
  const linkedPart = useRef(readContext("part"));
  const [request, setRequest] = useState({});
  const [referenceVersion, setReferenceVersion] = useState(0);
  const snapshotRef = useRef(null);
  const root = useRef(null),
    token = useRef(0),
    operation = useRef(false);
  const [draftMeta, setDraftMeta] = useState(null);
  const [editorId] = useState(() => crypto.randomUUID());
  const [recoverable, setRecoverable] = useState(null);
  const [cacheReadyKey, setCacheReadyKey] = useState(null);
  const [draftOffline, setDraftOffline] = useState(false);
  const syncBase = useRef(null);
  const cachedAlternative = useRef(null);
  const [versions, setVersions] = useState([]),
    [compareBase, setCompareBase] = useState(false);
  const [asset, setAsset] = useState(null);
  const [history, setHistory] = useState(() => ({
    past: [],
    present: structuredClone(initialDesign),
    future: [],
  }));
  const [baseline, setBaseline] = useState(() => JSON.stringify(initialDesign));
  const baselineRef = useRef(baseline);
  baselineRef.current = baseline;
  const [partId, setPartId] = useState(() =>
    readContext("part", initialDesign?.parts[0]?.id || ""),
  );
  useEffect(() => {
    if (active && !initialDesign && history.present)
      writeContext({ diyAsset: asset?.id, part: partId });
  }, [active, asset?.id, partId, initialDesign, !!history.present]);
  const [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false),
    [pending, setPending] = useState(null);
  const [partSearch, setPartSearch] = useState("");
  const [requestExpanded, setRequestExpanded] = useState(!initialDesign);
  const [newAiDesign, setNewAiDesign] = useState(false);

  const [preserveSize, setPreserveSize] = useState(true);
  const design = history.present,
    part = design?.parts.find((p) => p.id === partId);

  const designRef = useRef(design);
  designRef.current = design;
  const [hasPendingInput, setHasPendingInput] = useState(false);
  const pendingInputRef = useRef(false);
  pendingInputRef.current = hasPendingInput;
  const syncInputState = () => {
    setHasPendingInput(
      [
        ...(root.current?.querySelectorAll("input[data-number-value]") || []),
      ].some((input) => input.value !== input.dataset.numberValue),
    );
  };
  const generating = isGenerating(asset);
  const draftKey = `diy:${asset?.id || "new"}`;
  const draftSync = useDraftSync(
    draftKey,
    design,
    !initialDesign && !generating && !recoverable && draftMeta?.key === draftKey
      ? draftMeta.revision
      : null,
    (merged) => setHistory({ past: [], present: merged, future: [] }),
    {
      baseDocument: syncBase.current,
      onSaved: (document) => {
        syncBase.current = document;
        try {
          acknowledgeDraft(localStorage, `diy-cache:${draftKey}`, editorId, {
            syncedDocument: document,
          });
        } catch {
          /* 下次本地保存仍使用最新基线。 */
        }
      },
    },
  );
  useEffect(() => {
    let alive = true;
    setRecoverable(null);
    setDraftMeta(null);
    setCacheReadyKey(null);
    setDraftOffline(false);
    syncBase.current = JSON.parse(baselineRef.current);
    // 主动新建时保留旧草稿，避免它覆盖空白输入区。
    if (initialDesign || generating || newAiDesign) return;
    const sequence = token.current;
    let cached = null;
    try {
      const value = JSON.parse(localStorage.getItem(`diy-cache:${draftKey}`));
      if (value?.document && !designIssues(value.document).length)
        cached = value;
    } catch {
      /* 无有效缓存时读取服务草稿。 */
    }
    let cachedChoice =
      cached?.pendingAlternative &&
      !designIssues(cached.pendingAlternative).length
        ? cached.pendingAlternative
        : null;
    if (cached) {
      syncBase.current = cached.syncedDocument || cached.baseDocument || null;
      const action = draftRecoveryAction(
        designRef.current,
        cached.document,
        true,
        cached.baseDocument,
      );
      if (action === "restore" || (action === "none" && cached.history)) {
        designRef.current = structuredClone(cached.document);
        setHistory(
          restoreDiyHistory(
            cached,
            designRef.current,
            JSON.parse(baselineRef.current),
          ),
        );
        if (action === "restore") {
          setPartId(cached.document.parts[0]?.id || "");
          setRequestExpanded(false);
        }
      } else if (action === "choose") {
        // 在读取服务前备份差异缓存；即使断线也不丢掉另一个版本。
        try {
          localStorage.setItem(
            `diy-recovery:${draftKey}`,
            JSON.stringify(cached),
          );
        } catch {
          setError({ localKey: "diy.cannotBackUpTheOldDraft" });
          return;
        }
        cachedChoice = cached.document;
      }
    }
    cachedAlternative.current = cachedChoice;
    setCacheReadyKey(draftKey);
    const connection = createDraftReconnect(
      async (signal) => {
        try {
          const value = await api(`/drafts/${draftKey}`, { signal });
          if (!Number.isInteger(value?.revision) || value.revision < 0)
            throw localError("diy.invalidDraftVersion");
          if (value.document && designIssues(value.document).length)
            throw localError("diy.incompleteDraftData");
          return value;
        } catch (e) {
          if (alive) setDraftOffline(true);
          throw e;
        }
      },
      (remote) => {
        if (!alive) return;
        const latest = designRef.current;
        const choice = reconnectDiyDraft(
          latest,
          remote,
          syncBase.current,
          cachedChoice,
          sequence === token.current && !operation.current,
          pendingInputRef.current,
        );
        syncBase.current = choice.baseDocument;
        setDraftOffline(false);
        cachedAlternative.current = choice.alternative;
        if (choice.alternative) {
          setRecoverable({
            ...remote,
            document: choice.alternative,
            remoteDocument: remote.document,
            key: draftKey,
          });
        } else {
          if (choice.document && !sameDesign(choice.document, latest)) {
            setHistory({
              past: [],
              present: structuredClone(choice.document),
              future: [],
            });
            setPartId(choice.document.parts[0]?.id || "");
            setRequestExpanded(false);
          }
          setDraftMeta({ key: draftKey, revision: remote.revision });
        }
      },
    );
    const retry = () => {
      void connection.retry();
    };
    const visible = () => {
      if (globalThis.document.visibilityState === "visible") retry();
    };
    retry();
    globalThis.addEventListener("online", retry);
    globalThis.document.addEventListener("visibilitychange", visible);
    return () => {
      alive = false;
      connection.close();
      globalThis.removeEventListener("online", retry);
      globalThis.document.removeEventListener("visibilitychange", visible);
    };
  }, [draftKey, generating, newAiDesign]);
  useEffect(() => {
    if (initialDesign || generating || !design || cacheReadyKey !== draftKey)
      return;
    try {
      saveHistory(
        localStorage,
        `diy-cache:${draftKey}`,
        {
          editorId,
          document: design,
          baseDocument: JSON.parse(baselineRef.current),
          syncedDocument: syncBase.current,
          pendingAlternative:
            recoverable?.key === draftKey
              ? recoverable.document
              : cachedAlternative.current,
          updated_at: new Date().toISOString(),
        },
        history,
      );
    } catch {
      setError({ localKey: "diy.browserStorageIsLowSaveThe" });
    }
  }, [design, draftKey, cacheReadyKey, initialDesign, generating, recoverable]);
  useEffect(() => {
    setVersions([]);
    if (asset?.status !== "ready") return;
    let alive = true;
    api(`/diy/assets/${asset.id}/history`)
      .then((v) => {
        if (alive) setVersions(v.items);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [asset?.id, asset?.revision]);
  const dirty = useMemo(
    () => !sameDesign(design, JSON.parse(baseline)),
    [design, baseline],
  );
  const unsaved = dirty || hasPendingInput;
  const issues = useMemo(() => (design ? designIssues(design) : []), [design, t]);
  const { items, refresh } = useDiyAssets(asset, setError);
  const loadValue = (value, { newAiDesign = false } = {}) => {
    ++token.current;
    setNewAiDesign(newAiDesign);
    setCompareBase(false);
    setAsset(value);
    const next = value?.design || value?.request?.base || null;
    setHistory({ past: [], present: structuredClone(next), future: [] });
    setBaseline(JSON.stringify(next));
    setHasPendingInput(false);
    const request = value?.request;
    const resume = request?.base && value.status !== "ready";
    const selectedId = resume ? request.target_part_id : linkedPart.current;
    const selected = next?.parts.find((p) => p.id === selectedId);
    setPartId(selected?.id || next?.parts[0]?.id || "");
    setRequest({
      modifyScope: resume && selected ? "selected" : "all",
      preserveAiSize: resume ? (request.preserve_dimensions ?? true) : true,
      prompt: value?.status === "ready" ? "" : request?.prompt || "",
      referenceId: request?.reference_id || null,
    });
    linkedPart.current = "";
    setNotice("");
    setError("");

    setReferenceVersion((n) => n + 1);
    setPartSearch("");
    setRequestExpanded(
      !next ||
        ["queued", "running", "failed", "cancelled"].includes(value?.status),
    );
  };
  useEffect(
    () => () => {
      ++token.current;
    },
    [],
  );
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);
  useEffect(() => {
    if (design && !design.parts.some((p) => p.id === partId))
      setPartId(design.parts[0]?.id || "");
  }, [design, partId]);

  useEffect(() => {
    if (!generating || busy) return;
    let alive = true,
      timer;
    const poll = async () => {
      try {
        const value = await api(`/diy/assets/${asset.id}`);
        if (!alive) return;
        if (!isGenerating(value)) {
          loadValue(value);
          await refresh();
        } else {
          setAsset(value);
          timer = setTimeout(poll, 1500);
        }
      } catch (e) {
        if (alive) {
          setError(e);
          timer = setTimeout(poll, 4000);
        }
      }
    };
    timer = setTimeout(poll, 1000);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [asset?.id, generating, busy]);
  const commit = (update, group) => {
    const next =
      typeof update === "function"
        ? update(structuredClone(history.present))
        : update;
    if (lockedPartChange(history.present, next)) {
      setError({ localKey: "diy.unlockTheAffectedPartsFirst" });
      return false;
    }
    setHistory((h) => {
      return commitDesign(h, next, group);
    });
    setError("");
    setNotice("");
    return true;
  };
  const resolveRecovery = (restore, useRemote = false) => {
    if (!recoverable || recoverable.key !== draftKey || busy || generating)
      return;
    if (!restore && !inputValid()) return;
    const selected = useRemote
      ? recoverable.remoteDocument
      : restore
        ? recoverable.document
        : designRef.current;
    if (!selected) return;
    if (restore && lockedPartChange(designRef.current, selected)) {
      setError({ localKey: "diy.unlockTheAffectedPartsBeforeRestoring" });
      return;
    }
    try {
      localStorage.setItem(
        `diy-recovery:${draftKey}`,
        JSON.stringify({
          current: designRef.current,
          alternative: recoverable.document,
          remote: recoverable.remoteDocument,
        }),
      );
      localStorage.setItem(
        `diy-cache:${draftKey}`,
        JSON.stringify({
          editorId,
          document: selected,
          syncedDocument: recoverable.remoteDocument || null,
          baseDocument: JSON.parse(baselineRef.current),
          updated_at: new Date().toISOString(),
        }),
      );
    } catch {
      setError({ localKey: "diy.cannotSaveYourDraftChoiceFree" });
      return;
    }
    if (restore && !commit(selected)) return;
    syncBase.current = recoverable.remoteDocument || null;
    cachedAlternative.current = null;
    if (restore) setPartId(selected.parts[0]?.id || "");
    setDraftMeta({ key: draftKey, revision: recoverable.revision });
    setRecoverable(null);
  };
  const undo = () =>
    setHistory((h) =>
      h.past.length
        ? {
            past: h.past.slice(0, -1),
            present: h.past.at(-1),
            future: [...h.future, h.present],
          }
        : h,
    );
  const redo = () =>
    setHistory((h) =>
      h.future.length
        ? {
            past: [...h.past, h.present],
            present: h.future.at(-1),
            future: h.future.slice(0, -1),
          }
        : h,
    );
  const patchPart = (key, value) =>
    commit((d) => {
      const p = d.parts.find((p) => p.id === partId);
      if (!p.edit_locked || key === "edit_locked" || key === "edit_hidden")
        p[key] = value;
      return d;
    });
  const inputValid = () => {
    // 数值输入按失焦提交；先完成提交，再读取最新设计，避免保存旧值。
    const focused = document.activeElement;
    if (root.current?.contains(focused) && focused.matches("input")) {
      flushSync(() => focused.blur());
    }
    const invalid = root.current?.querySelector(
      'input:invalid, input[aria-invalid="true"]',
    );
    if (invalid) {
      invalid.focus();
      setError({ localKey: "diy.fixTheFieldsMarkedInRed" });
      return false;
    }
    const currentIssues = designRef.current
      ? designIssues(designRef.current)
      : [];
    if (currentIssues.length) {
      // Render the current validation issue in the active language.
      setError("");
      return false;
    }
    return true;
  };
  const act = async (fn) => {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (e) {
      setError(e);
    } finally {
      operation.current = false;
      setBusy(false);
    }
  };
  const guard = (run, label = "diy.discardUnsavedChanges") => {
    if (
      unsaved ||
      root.current?.querySelector('input:invalid, input[aria-invalid="true"]')
    )
      setPending({ run, label });
    else run();
  };
  const open = (entry) =>
    guard(() =>
      act(async () => {
        const sequence = ++token.current;
        const value = await api(`/diy/assets/${entry.id}`);
        if (sequence === token.current) loadValue(value);
      }),
    );
  const createDesign = (next) => {
    loadValue(null);
    // 新设计有独立的编辑历史，旧素材的部件锁只约束旧素材。
    setHistory({ past: [], present: next, future: [] });
    setPartId(next.parts[0].id);
  };
  const createBlank = () =>
    guard(() =>
      createDesign({
        name: t("diy.myDiyFurniture"),
        category: "furniture",
        parts: [newPart()],
      }),
    );
  const focusPrompt = () => {
    setRequestExpanded(true);
    requestAnimationFrame(() => promptInput.current?.focus());
  };
  const clearAsset = () => {
    // 离开已保存素材时保留新建区的草稿，避免它在移除后自动接管编辑器。
    loadValue(null, { newAiDesign: true });
    if (!initialDesign) writeContext({ diyAsset: null, part: null });
  };
  const startNew = () =>
    guard(() => {
      clearAsset();
      focusPrompt();
    });
  const persist = async (current, asNew = false) => {
    const path =
      asset?.status === "ready" && !asNew
        ? `/diy/assets/${asset.id}/save`
        : "/diy/assets";
    const value = await api(
      path,
      json({ design: current, revision: asset?.revision || 0 }),
    );
    loadValue(value);
    await refresh();
  };
  const save = async (asNew = false) => {
    if (!design || !inputValid()) return;
    const current = structuredClone(designRef.current);
    if (
      !asNew &&
      asset?.status === "ready" &&
      JSON.stringify(current) === baseline
    ) {
      setNotice({ localKey: "diy.thisAssetIsUpToDate" });
      return;
    }
    await act(() => persist(current, asNew));
  };

  const addPart = () => {
    if (!design || design.parts.length >= rules.maxPartsPerAsset) return;
    const next = newPart();
    commit((d) => {
      d.parts.push(next);
      return d;
    });
    setPartId(next.id);
    setPartSearch("");
  };

  const dimensions =
    design && !issues.length ? designBounds(design).dimensions : null;
  const requestOpen = useRef(null);
  useEffect(() => {
    if (!openAssetRequest || requestOpen.current === openAssetRequest) return;
    requestOpen.current = openAssetRequest;
    open({ id: openAssetRequest.id });
  }, [openAssetRequest]);
  const shortcut = (e) => {
    if (!active || busy || generating || pending || !(e.ctrlKey || e.metaKey))
      return;
    const key = e.key.toLowerCase();
    if (key === "s") {
      e.preventDefault();
      e.target.blur();
      requestAnimationFrame(() =>
        root.current?.querySelector("[data-diy-save]")?.click(),
      );
    }
    if (["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName)) return;
    if (key === "z" || key === "y") {
      e.preventDefault();
      e.stopPropagation();
      if (key === "y" || e.shiftKey) redo();
      else undo();
    }
  };
  const startTemplate = (id) =>
    guard(() => {
      createDesign(furnitureTemplate(id));
      setRequestExpanded(false);
      requestAnimationFrame(() =>
        workbench.current?.scrollIntoView({ block: "nearest" }),
      );
    });
  return (
    <section
      className="diy-page"
      aria-label={t("diy.furnitureDiyPage")}
      onKeyDown={shortcut}
    >
      <header className="diy-page-heading">
        <div>
          <h1>{t("diy.furnitureDiy")}</h1>
        </div>
        <button
          className="secondary-button"
          disabled={busy}
          onClick={() =>
            onUse ? guard(onClose, "diy.discardAndGoBack") : onClose()
          }
        >
          <ArrowLeft size={15} />
          {onUse && closeAfterUse
            ? t("diy.backToDesignEditor")
            : t("diy.backToWorkspace")}
        </button>
      </header>
      <div
        ref={root}
        className="diy-studio"
        onChangeCapture={syncInputState}
        onBlurCapture={() => requestAnimationFrame(syncInputState)}
      >
        {pending && (
          <div className="diy-confirm" role="alert">
            <span>
              {t(pending.message || "diy.youHaveUnsavedChangesContinue")}
            </span>
            <button
              onClick={() => {
                const action = pending.run;
                setPending(null);
                action();
              }}
            >
              {t(pending.label)}
            </button>
            <button onClick={() => setPending(null)}>
              {t("diy.backToEditing")}
            </button>
          </div>
        )}
        <div className="diy-columns">
          <aside
            className="diy-library"
            aria-label={t("diy.furniturePartsAndAssets")}
          >
            <div className="creative-panel-heading">
              <PencilLine size={16} aria-hidden="true" />
              <h3>{t("diy.designAssistant")}</h3>
            </div>
            <div className="diy-creation-actions">
              <button
                className="primary-button diy-new"
                disabled={busy}
                onClick={startNew}
              >
                <Sparkles size={14} />
                {t("diy.newAiDesign")}
              </button>
              <button
                className="secondary-button"
                disabled={busy}
                onClick={createBlank}
              >
                <Plus size={14} />
                {t("diy.blankDesign")}
              </button>
            </div>
            <DiyRequest
              promptInput={promptInput}
              referenceVersion={referenceVersion}
              asset={asset}
              busy={busy}
              requestExpanded={requestExpanded}
              setRequestExpanded={setRequestExpanded}
              design={design}
              part={part}
              designRef={designRef}
              generating={generating}
              refresh={refresh}
              loadValue={loadValue}
              inputValid={inputValid}
              act={act}
              guard={guard}
              request={request}
              setRequest={setRequest}
            />
            <DiyLibrary
              items={items}
              asset={asset}
              setError={setError}
              busy={busy}
              generating={generating}
              refresh={refresh}
              act={act}
              open={open}
              startTemplate={startTemplate}
            />
          </aside>
          <DiyWorkbench
            workbench={workbench}
            snapshotRef={snapshotRef}
            root={root}
            recoverable={recoverable}
            draftOffline={draftOffline}
            compareBase={compareBase}
            setCompareBase={setCompareBase}
            asset={asset}
            partId={partId}
            setPartId={setPartId}
            setError={setError}
            busy={busy}
            design={design}
            generating={generating}
            draftSync={draftSync}
            commit={commit}
            resolveRecovery={resolveRecovery}
            focusPrompt={focusPrompt}
            dimensions={dimensions}
            startTemplate={startTemplate}
          />
          <DiyProperties
            versions={versions}
            asset={asset}
            history={history}
            baseline={baseline}
            partId={partId}
            setPartId={setPartId}
            setError={setError}
            setNotice={setNotice}
            busy={busy}
            partSearch={partSearch}
            setPartSearch={setPartSearch}
            design={design}
            part={part}
            generating={generating}
            commit={commit}
            undo={undo}
            redo={redo}
            patchPart={patchPart}
            inputValid={inputValid}
            guard={guard}
            addPart={addPart}
          />
        </div>
        {(error || issues.length > 0) && (
          <div className="diy-error" role="alert">
            {displayApiError(error || issues[0], t)}
          </div>
        )}
        {notice && (
          <div className="diy-notice" role="status">
            {displayApiError(notice, t)}
          </div>
        )}
        <DiyFooter
          onClose={onClose}
          onUse={onUse}
          onLibrary={onLibrary}
          saveBeforeUse={saveBeforeUse}
          closeAfterUse={closeAfterUse}
          useLabel={useLabel}
          asset={asset}
          baseline={baseline}
          busy={busy}
          setPending={setPending}
          preserveSize={preserveSize}
          design={design}
          designRef={designRef}
          generating={generating}
          unsaved={unsaved}
          issues={issues}
          refresh={refresh}
          clearAsset={clearAsset}
          inputValid={inputValid}
          act={act}
          guard={guard}
          save={save}
          persist={persist}
        />
        {placementSize && (
          <label className="diy-preserve-size">
            <input
              type="checkbox"
              checked={preserveSize}
              onChange={(e) => setPreserveSize(e.target.checked)}
            />
            {t("diy.keepOverallDimensionsInTheLayout")}
            {placementSize.map((n) => n.toFixed(2)).join(" × ")}{" "}
            {t("diy.mClearToUseTheCurrent")}
          </label>
        )}
        {!onUse && (
          <p className="diy-footnote">
            {t("diy.selectACompletedLayoutAboveTo")}
          </p>
        )}
      </div>
    </section>
  );
}

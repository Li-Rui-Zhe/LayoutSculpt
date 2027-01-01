import { displayApiError } from "../apiErrors.js";
import { useTranslation } from "react-i18next";
import WorkspaceSidebar from "../components/WorkspaceSidebar.jsx";
import { InlineProgress } from "../components/LoadingProgress.jsx";
import OperationStatus from "../components/OperationStatus.jsx";
import { useBoundaryLoad } from "../components/ProgressBoundary.jsx";
import { useEffect, useRef, useState } from "react";
import {
  Cloud,
  Monitor,
  Eye,
  EyeOff,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  KeyRound,
  ExternalLink,
  ArrowRight,
  X,
} from "lucide-react";
import { api } from "../api.js";
import CodexRuntime from "./CodexRuntime.jsx";
import LayoutLensPanel from "./LayoutLensPanel.jsx";
import {
  providerNames as names,
  providerOptions,
  savedModelId,
  readableModelId,
  hasConnectionChanges,
  needsCodexSetup,
} from "./connectionState.js";
import "./ai-connections.css";

export default function AiConnections({ lastLensStatus }) {
  const { t } = useTranslation();
  const [settings, setSettings] = useState(null);
  const [provider, setProvider] = useState("codex");
  const [catalog, setCatalog] = useState(null);
  const [defaultCatalog, setDefaultCatalog] = useState(null);
  const [model, setModel] = useState("");
  const [key, setKey] = useState("");
  const [visible, setVisible] = useState(false);
  const [phase, setPhase] = useState("loading");
  const [failure, setError] = useState("");
  const error = failure?.key ? t(failure.key) : displayApiError(failure, t);
  const [reloadNeeded, setReloadNeeded] = useState(false);
  const [notice, setNotice] = useState("");
  const [readingModels, setReadingModels] = useState(false);
  const [catalogError, setCatalogError] = useState("");
  const [modelTest, setModelTest] = useState(null);
  const catalogRequest = useRef(null),
    catalogSequence = useRef(0);
  const request = useRef(null),
    sequence = useRef(0);
  const busy = phase !== "idle";
  const managedLoad = useBoundaryLoad(
    phase === "loading" && !settings,
    t("connections.loading"),
    !settings ? error : "",
  );
  const selected = catalog?.items.find(
    (item) => item.id === (model || catalog.default_model),
  );
  const configured = settings?.deepseek.configured;
  const changed = hasConnectionChanges(settings, provider, model, key);
  const saved = settings?.revision > 0 && !changed && !reloadNeeded && !error;
  const currentModelId = savedModelId(settings, settings?.default_provider);
  const currentCatalog =
    catalog?.provider === settings?.default_provider ? catalog : defaultCatalog;
  const currentModel = currentCatalog?.items.find(
    (item) => item.id === currentModelId,
  );
  const currentModelLabel = currentModelId
    ? currentModel?.name || readableModelId(currentModelId)
    : currentCatalog?.default_model
      ? t("connections.serviceModel", {
          name: readableModelId(currentCatalog.default_model),
        })
      : settings?.default_provider === "deepseek"
        ? t("connections.afterSave")
        : t("connections.localModel");
  const missingModel = Boolean(
    model && catalog && !catalog.items.some((item) => item.id === model),
  );
  const stopCatalogRead = () => {
    ++catalogSequence.current;
    catalogRequest.current?.abort();
    setReadingModels(false);
    setCatalogError("");
  };
  const readSavedCatalog = async (source) => {
    stopCatalogRead();
    const token = catalogSequence.current;
    const controller = new AbortController();
    catalogRequest.current = controller;
    setReadingModels(true);
    try {
      const value = await api(`/models?provider=${source}`, {
        signal: controller.signal,
        timeoutMs: 55000,
      });
      if (token !== catalogSequence.current) return;
      setCatalog(value);
      // A working model list already proves the local CLI can speak the protocol.
      if (
        source === "codex" &&
        value.items?.some((item) => item.available !== false)
      ) {
        setSettings((previous) => {
          const runtime = previous?.codex.runtime;
          if (!runtime || runtime.status !== "unchecked") return previous;
          return {
            ...previous,
            codex: {
              ...previous.codex,
              connected: true,
              runtime: {
                ...runtime,
                status: "ready",
                code: null,
                action: null,
                connected: true,
              },
            },
          };
        });
      }
    } catch (e) {
      if (token !== catalogSequence.current) return;
      // A failed catalog read alone cannot distinguish sign-in from an old CLI.
      if (source === "codex" && e.status === 503) {
        try {
          const { diagnostics, catalog } = await api("/ai/codex/check", {
            method: "POST",
            signal: controller.signal,
            timeoutMs: 65000,
          });
          if (token !== catalogSequence.current) return;
          setSettings((previous) => ({
            ...previous,
            codex: {
              ...previous.codex,
              runtime: diagnostics,
              connected: diagnostics.connected,
            },
          }));
          if (catalog) setCatalog({ ...catalog, provider: "codex" });
          return;
        } catch {
          // Keep the original error if the local service itself is unavailable.
        }
      }
      if (token === catalogSequence.current) setCatalogError(e);
    } finally {
      if (token === catalogSequence.current) setReadingModels(false);
    }
  };
  const applyCatalog = (value, preferred) => {
    setCatalog(value);
    setModel(preferred ?? value?.default_model ?? "");
  };
  const load = async () => {
    const current = ++sequence.current;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPhase("loading");
    setNotice("");
    setError("");
    setModelTest(null);
    stopCatalogRead();
    try {
      const value = await api("/ai/settings", { signal: controller.signal });
      if (current !== sequence.current) return;
      setDefaultCatalog(null);
      setSettings(value);
      const source = value.revision > 0 ? value.default_provider : "codex";
      setProvider(source);
      setKey("");
      setVisible(false);
      setCatalog(null);
      setModel(savedModelId(value, source));
      setReloadNeeded(false);
      if (
        source === "deepseek"
          ? value.deepseek.configured
          : value.codex.available
      )
        void readSavedCatalog(source);
    } catch (e) {
      if (current === sequence.current) setError(e);
    } finally {
      if (current === sequence.current) setPhase("idle");
    }
  };
  useEffect(() => {
    void load();
    return () => {
      ++sequence.current;
      request.current?.abort();
      ++catalogSequence.current;
      catalogRequest.current?.abort();
    };
  }, []);
  const choose = (value) => {
    if (busy || value === provider) return;
    if (provider === settings.default_provider && catalog)
      setDefaultCatalog(catalog);
    setProvider(value);
    stopCatalogRead();
    setCatalog(null);
    setModel(savedModelId(settings, value));
    setKey("");
    setVisible(false);
    setError("");
    setNotice("");
    setModelTest(null);
    if (value === "deepseek" ? configured : settings.codex.available)
      void readSavedCatalog(value);
  };
  const send = async (testing = false, removeKey = false) => {
    const current = ++sequence.current;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPhase(testing ? "testing" : "saving");
    setError("");
    setNotice("");
    setModelTest(null);
    stopCatalogRead();
    try {
      const body = {
        provider: removeKey ? "codex" : provider,
        ...(provider === "deepseek" && key.trim() && !removeKey
          ? { api_key: key.trim() }
          : {}),
        ...(!testing
          ? {
              revision: settings.revision,
              model: model || null,
              ...(removeKey ? { remove_key: true } : {}),
            }
          : {}),
      };
      const value = await api(testing ? "/ai/test" : "/ai/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
        timeoutMs: 65000,
      });
      if (current !== sequence.current) return;
      if (testing) {
        applyCatalog(value.catalog, model || undefined);
        setNotice("connections.updated");
      } else {
        applyCatalog(
          value.catalog,
          savedModelId(value, value.default_provider),
        );
        setDefaultCatalog(null);
        setSettings(value);
        setKey("");
        setVisible(false);
        setReloadNeeded(false);
        if (removeKey) setProvider(value.default_provider);
        if (removeKey) setNotice("connections.keyRemoved");
        window.dispatchEvent(
          new CustomEvent("habitat:ai-changed", {
            detail: { provider: value.default_provider },
          }),
        );
      }
    } catch (e) {
      if (current !== sequence.current) return;
      const uncertain = !testing && (e.status === 409 || !e.status);
      if (uncertain) setReloadNeeded(true);
      setError(uncertain ? { key: "connections.uncertain" } : e);
      if (provider === "codex") {
        try {
          await refreshCodex();
        } catch {}
      }
    } finally {
      if (current === sequence.current) setPhase("idle");
    }
  };
  const testModel = async () => {
    const current = ++sequence.current;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPhase("testing-model");
    setModelTest(null);
    try {
      const value = await api("/ai/deepseek/test-model", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "deepseek",
          model: model || null,
          ...(key.trim() ? { api_key: key.trim() } : {}),
        }),
        signal: controller.signal,
        timeoutMs: 55000,
      });
      if (current === sequence.current) {
        const label =
          catalog?.items.find((item) => item.id === value.model)?.name ||
          readableModelId(value.model);
        setModelTest({
          success: true,
          model: label,
        });
      }
    } catch (e) {
      if (current === sequence.current)
        setModelTest({ success: false, error: e });
    } finally {
      if (current === sequence.current) setPhase("idle");
    }
  };
  const refreshCodex = async (reloadModels = false) => {
    const value = await api("/ai/settings");
    setSettings((previous) =>
      previous ? { ...previous, codex: value.codex } : previous,
    );
    if (reloadModels && value.codex.runtime?.status === "ready")
      await readSavedCatalog("codex");
  };
  const codexReport = settings?.codex.runtime;
  const setupRequired = settings && needsCodexSetup(settings.codex);
  const codexStatus =
    !settings?.codex.available || codexReport?.code === "not_installed"
      ? t("connections.install")
      : codexReport?.code === "incompatible"
        ? t("connections.incompatible")
        : codexReport?.status === "ready"
          ? t("connections.connected")
          : codexReport?.status === "disconnected"
            ? t("connections.disconnected")
            : codexReport?.action === "login" ||
                codexReport?.code === "authentication"
              ? t("connections.signIn")
              : t("connections.installed");
  return (
    <section
      className="settings-page ai-connections ai-simple"
      aria-label={t("connections.settings")}
    >
      <header className="settings-heading ai-page-heading">
        <h1>{t("connections.title")}</h1>
        <button className="ai-text-button" disabled={busy} onClick={load}>
          <RefreshCw size={14} />
          {t("connections.refresh")}
        </button>
      </header>
      <div className="ai-settings-body">
        <OperationStatus
          active={phase === "loading" && (!!settings || !managedLoad)}
          failed={!!error}
          background={!!settings}
          label={t("connections.loading")}
          successLabel={t("connections.loaded")}
        />
        {(error || (reloadNeeded && phase !== "loading")) && (
          <div className="ai-feedback error" role="alert">
            <AlertCircle size={16} />
            <span>{error || t("connections.changed")}</span>
            {(reloadNeeded || !settings) && (
              <button disabled={busy} onClick={load}>
                {t("connections.reload")}
              </button>
            )}
            {!reloadNeeded && (
              <button
                aria-label={t("connections.dismiss")}
                onClick={() => setError("")}
              >
                <X size={16} aria-hidden="true" />
              </button>
            )}
          </div>
        )}
        {settings?.warning && (
          <p className="ai-feedback warning" role="status">
            {displayApiError(
              { code: settings.warning_code, message: settings.warning },
              t,
            )}
          </p>
        )}
        {!settings ? (
          <div className="ai-loading" role="status">
            {!busy && t("connections.failed")}
          </div>
        ) : (
          <div className="settings-layout ai-settings-layout">
            <section
              className="ai-connection-panel"
              aria-label={t("connections.service")}
            >
              <div
                className="ai-provider-cards"
                role="group"
                aria-label={t("connections.provider")}
              >
                {providerOptions
                  .map(([id, spec]) =>
                    spec.connection === "runtime"
                      ? [id, Monitor, codexStatus]
                      : [
                          id,
                          Cloud,
                          settings[id]?.configured
                            ? t("connections.configured")
                            : t("connections.configure"),
                        ],
                  )
                  .map(([id, Icon, status]) => (
                    <button
                      key={id}
                      type="button"
                      disabled={busy}
                      aria-pressed={provider === id}
                      onClick={() => choose(id)}
                      className="ai-provider-card"
                    >
                      <span className="ai-provider-icon" aria-hidden="true">
                        <Icon size={18} />
                      </span>
                      <span className="ai-provider-label">
                        <strong>{names[id]}</strong>
                        <span>{status}</span>
                      </span>
                      {settings.revision > 0 &&
                        !reloadNeeded &&
                        settings.default_provider === id && (
                          <span className="ai-default-tag">
                            {t("connections.default")}
                          </span>
                        )}
                    </button>
                  ))}
              </div>
              <h2 id="ai-provider-title">
                {t("connections.providerTitle", { name: names[provider] })}
              </h2>
              <div className="ai-connection-fields">
                {provider === "deepseek" ? (
                  <div className="ai-deepseek-fields">
                    <div className="ai-key-label">
                      <label htmlFor="ai-api-key">DeepSeek API Key</label>
                      {configured && (
                        <span className="ai-saved-key" role="status">
                          <CheckCircle2 size={13} aria-hidden="true" />
                          {t("connections.saved")}{" "}
                          <code>
                            {settings.deepseek.key_hint || "••••••••"}
                          </code>
                        </span>
                      )}
                      <a
                        href="https://platform.deepseek.com/api_keys"
                        target="_blank"
                        rel="noreferrer"
                      >
                        {t("connections.getKey")}
                        <ExternalLink size={12} />
                      </a>
                    </div>
                    <div className="ai-key-input">
                      <KeyRound size={16} />
                      <input
                        id="ai-api-key"
                        type={visible ? "text" : "password"}
                        autoComplete="new-password"
                        spellCheck={false}
                        placeholder={
                          configured
                            ? t("connections.reuse")
                            : t("connections.paste")
                        }
                        value={key}
                        disabled={busy}
                        maxLength={4096}
                        onChange={(e) => {
                          setKey(e.target.value);
                          stopCatalogRead();
                          setCatalog(null);
                          setError("");
                          setNotice("");
                          setModelTest(null);
                        }}
                      />
                      <button
                        type="button"
                        disabled={!key}
                        aria-label={
                          visible
                            ? t("connections.hideKey")
                            : t("connections.showKey")
                        }
                        onClick={() => setVisible(!visible)}
                      >
                        {visible ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                    {provider === "deepseek" && configured && (
                      <details className="ai-advanced ai-remove">
                        <summary>{t("connections.keyManagement")}</summary>
                        <p>{t("connections.removeNote")}</p>
                        <button
                          disabled={busy || reloadNeeded}
                          onClick={() => send(false, true)}
                        >
                          {t("connections.remove")}
                        </button>
                      </details>
                    )}
                  </div>
                ) : (
                  <CodexRuntime
                    initial={settings.codex.runtime}
                    connection={settings.codex}
                    busy={busy}
                    onPhase={setPhase}
                    onConnect={() => send()}
                    onEnvironment={refreshCodex}
                    onResult={(value, diagnostics, replace) => {
                      if (replace) {
                        stopCatalogRead();
                        applyCatalog(value);
                      }
                      if (diagnostics)
                        setSettings((previous) => ({
                          ...previous,
                          codex: {
                            ...previous.codex,
                            runtime: diagnostics,
                            connected: diagnostics.connected,
                          },
                        }));
                      window.dispatchEvent(
                        new Event("habitat:runtime-changed"),
                      );
                    }}
                  />
                )}
                <div className="ai-model-options">
                  <section
                    className="ai-model-picker"
                    aria-label={t("connections.modelSettings")}
                  >
                    <label htmlFor="ai-default-model">
                      {t("connections.defaultModel")}
                    </label>
                    <div className="ai-model-controls">
                      <select
                        id="ai-default-model"
                        value={model}
                        disabled={busy}
                        onChange={(e) => {
                          setModel(e.target.value);
                          setNotice("");
                          setModelTest(null);
                        }}
                      >
                        <option value="">{t("connections.auto")}</option>
                        {model &&
                          !catalog?.items.some((item) => item.id === model) && (
                            <option value={model}>
                              {readableModelId(model)}
                              {catalog ? t("connections.missing") : ""}
                            </option>
                          )}
                        {catalog?.items.map((item) => (
                          <option
                            key={item.id}
                            value={item.id}
                            disabled={item.available === false}
                          >
                            {item.name}
                            {item.available === false
                              ? t("connections.unavailable")
                              : item.supports_image === true
                                ? t("connections.vision")
                                : item.supports_image === false
                                  ? t("connections.text")
                                  : ""}
                          </option>
                        ))}
                      </select>
                      <button
                        className="ai-text-button"
                        disabled={
                          busy ||
                          (provider === "codex" && setupRequired) ||
                          readingModels ||
                          (provider === "deepseek" &&
                            !configured &&
                            !key.trim())
                        }
                        onClick={() => send(true)}
                      >
                        <RefreshCw size={14} />
                        {readingModels || phase === "testing"
                          ? t("connections.reading")
                          : t("connections.models")}
                      </button>
                    </div>
                    {catalogError && (
                      <p className="ai-catalog-error">
                        {displayApiError(catalogError, t)}
                      </p>
                    )}
                    {missingModel && (
                      <p className="ai-catalog-error">
                        {t("connections.chooseAgain")}
                      </p>
                    )}
                  </section>
                  {provider === "deepseek" && (
                    <section
                      className="ai-model-test"
                      aria-labelledby="ai-model-test-title"
                    >
                      <p id="ai-model-test-title">
                        {t("connections.testCost")}
                      </p>
                      <button
                        type="button"
                        className="ai-model-test-button"
                        disabled={
                          busy ||
                          missingModel ||
                          selected?.available === false ||
                          (!configured && !key.trim())
                        }
                        onClick={testModel}
                      >
                        {phase === "testing-model"
                          ? t("connections.testing")
                          : t("connections.test")}
                      </button>
                      <div
                        className="ai-model-test-status"
                        role="status"
                        aria-atomic="true"
                      >
                        {modelTest && (
                          <p
                            className={modelTest.success ? "success" : "error"}
                          >
                            {modelTest.success ? (
                              <CheckCircle2 size={16} aria-hidden="true" />
                            ) : (
                              <AlertCircle size={16} aria-hidden="true" />
                            )}
                            <span>
                              {modelTest.success
                                ? t("connections.tested", {
                                    name: modelTest.model,
                                  })
                                : displayApiError(modelTest.error, t)}
                            </span>
                          </p>
                        )}
                      </div>
                    </section>
                  )}
                </div>
                {notice && (
                  <div className="ai-feedback success" role="status">
                    <CheckCircle2 size={17} />
                    <span>{t(notice)}</span>
                    <button
                      aria-label={t("connections.success")}
                      onClick={() => setNotice("")}
                    >
                      <X size={16} aria-hidden="true" />
                    </button>
                  </div>
                )}
                <footer className="ai-save-row" data-saved={saved || undefined}>
                  <div className="ai-save-notes">
                    {saved && (
                      <span className="ai-save-result" role="status">
                        <CheckCircle2 size={18} />
                        {t("connections.savedDefault", {
                          provider: names[settings.default_provider],
                          model: currentModelLabel,
                        })}
                      </span>
                    )}
                    {(error || reloadNeeded) && (
                      <span className="ai-save-error">
                        {reloadNeeded ? t("connections.unknown") : error}
                      </span>
                    )}
                    {changed && !reloadNeeded && (
                      <span className="ai-unsaved-note" role="status">
                        {provider !== settings.default_provider
                          ? t("connections.willSwitch")
                          : t("connections.unsaved")}
                      </span>
                    )}
                    <p className="ai-data-note">{t("connections.data")}</p>
                  </div>
                  <button
                    className="primary-button"
                    disabled={
                      busy ||
                      saved ||
                      reloadNeeded ||
                      missingModel ||
                      selected?.available === false ||
                      (provider === "deepseek" && !configured && !key.trim()) ||
                      (provider === "codex" && setupRequired)
                    }
                    onClick={() => send()}
                  >
                    {saved ? (
                      <CheckCircle2 size={17} />
                    ) : (
                      <InlineProgress
                        active={phase === "saving"}
                        failed={!!error}
                        fallback={<ArrowRight size={16} />}
                      />
                    )}{" "}
                    {phase === "saving"
                      ? t("connections.saving")
                      : saved
                        ? t("connections.savedProvider", {
                            provider: names[provider],
                          })
                        : t(
                            settings.revision > 0
                              ? "connections.use"
                              : "connections.connect",
                            { provider: names[provider] },
                          )}
                  </button>
                </footer>
              </div>
            </section>
            <WorkspaceSidebar
              label={t("connections.sidebar")}
              className="ai-source-column"
            >
              <section
                className="ai-saved-summary"
                aria-label={t("connections.summary")}
                data-uncertain={reloadNeeded || undefined}
              >
                <span className="ai-summary-label">
                  {reloadNeeded ? (
                    <AlertCircle size={16} aria-hidden="true" />
                  ) : (
                    settings.revision > 0 && (
                      <CheckCircle2 size={16} aria-hidden="true" />
                    )
                  )}
                  {reloadNeeded ? t("connections.last") : t("connections.new")}
                </span>
                {settings.revision > 0 ? (
                  <div className="ai-summary-selection">
                    <strong>{names[settings.default_provider]}</strong>
                    <span className="ai-saved-model">{currentModelLabel}</span>
                    {!reloadNeeded &&
                      settings.default_provider === "codex" &&
                      settings.codex.runtime?.status === "ready" && (
                        <span className="ai-connected-badge">
                          <CheckCircle2 size={13} aria-hidden="true" />
                          {t("connections.connected")}
                        </span>
                      )}
                  </div>
                ) : (
                  <strong>{t("connections.unset")}</strong>
                )}
              </section>
              <LayoutLensPanel
                settings={settings}
                lastStatus={lastLensStatus}
              />
            </WorkspaceSidebar>
          </div>
        )}
      </div>
    </section>
  );
}

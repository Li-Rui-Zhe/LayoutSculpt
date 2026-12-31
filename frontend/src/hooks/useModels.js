import { displayApiError } from "../apiErrors.js";
import { i18n } from "../i18n/index.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import {
  chooseEffort,
  chooseModel,
  selectableModel,
} from "./modelSelection.js";

const effortLevels = new Set([
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
]);
export const effortLabel = (value) =>
  effortLevels.has(value)
    ? i18n.t("create." + value)
    : value || i18n.t("create.serviceDefault");

export function useModels({
  initialModel = "",
  initialEffort = "",
  preferredEffort = "",
  rememberEffort = true,
  requiresImage = true,
} = {}) {
  const initialProvider = initialModel
    ? initialModel.startsWith("deepseek::")
      ? "deepseek"
      : "codex"
    : "";
  const [provider, setProvider] = useState(initialProvider);
  const providerRef = useRef(initialProvider);
  const manualChoice = useRef(Boolean(initialModel));
  const [catalog, setCatalog] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [model, setModel] = useState(() => {
    try {
      return initialModel || localStorage.getItem("habitat-model") || "";
    } catch {
      return initialModel || "";
    }
  });
  const [savedEfforts, setSavedEfforts] = useState(() => {
    const initial =
      initialModel && initialEffort ? { [initialModel]: initialEffort } : {};
    if (!rememberEffort) return initial;
    try {
      const value = JSON.parse(localStorage.getItem("habitat-model-efforts"));
      return value && typeof value === "object" && !Array.isArray(value)
        ? { ...value, ...initial }
        : initial;
    } catch {
      return initial;
    }
  });
  const sequence = useRef(0);
  const refresh = useCallback(
    async (force = false) => {
      const token = ++sequence.current;
      setLoading(true);
      setError("");
      try {
        let source = providerRef.current;
        if (!source) {
          const settings = await api("/ai/settings");
          if (token !== sequence.current) return;
          source = settings.default_provider;
          providerRef.current = source;
          setProvider(source);
        }
        const next = await api(
          `/models?provider=${source}${force ? "&refresh=true" : ""}`,
          { timeoutMs: 55000 },
        );
        if (token !== sequence.current) return;
        setCatalog(next);
        setModel((current) => {
          let saved = "";
          try {
            saved = localStorage.getItem(`habitat-model:${source}`) || "";
          } catch {}
          return chooseModel(
            next,
            !manualChoice.current && next.configured_default
              ? next.default_model
              : current || saved,
            requiresImage,
          );
        });
      } catch (e) {
        if (token !== sequence.current) return;
        setError(e);
        setCatalog(null);
      } finally {
        if (token === sequence.current) setLoading(false);
      }
    },
    [requiresImage],
  );
  useEffect(() => {
    refresh();
    return () => {
      sequence.current += 1;
    };
  }, [refresh]);
  const selectProvider = useCallback(
    (value) => {
      if (!["codex", "deepseek"].includes(value)) return;
      providerRef.current = value;
      manualChoice.current = false;
      setProvider(value);
      setModel("");
      setCatalog(null);
      void refresh();
    },
    [refresh],
  );
  useEffect(() => {
    const changed = (event) => selectProvider(event.detail.provider);
    window.addEventListener("habitat:ai-changed", changed);
    return () => window.removeEventListener("habitat:ai-changed", changed);
  }, [selectProvider]);
  const select = (id) => {
    manualChoice.current = true;
    setModel(id);
    try {
      localStorage.setItem("habitat-model", id);
      localStorage.setItem(`habitat-model:${providerRef.current}`, id);
    } catch {
      /* Model selection still works for this session. */
    }
  };
  const selected = catalog?.items.find((item) => item.id === model);
  const { efforts, defaultEffort, effort } = chooseEffort(
    selected,
    savedEfforts[model],
    preferredEffort,
  );
  const selectEffort = (value) => {
    if (!efforts.includes(value) && (value !== "" || defaultEffort)) return;
    const next = { ...savedEfforts, [model]: value };
    setSavedEfforts(next);
    if (!rememberEffort) return;
    try {
      localStorage.setItem("habitat-model-efforts", JSON.stringify(next));
    } catch {
      /* Effort remains in React state. */
    }
  };
  return {
    provider,
    selectProvider,
    catalog,
    loading,
    error: displayApiError(error, i18n.t),
    model,
    select,
    refresh,
    selected,
    efforts,
    defaultEffort,
    effort,
    selectEffort,
    requiresImage,
    ready: !loading && !error && selectableModel(selected, requiresImage),
  };
}

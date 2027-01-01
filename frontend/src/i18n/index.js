import { languages, defaultLanguage, languageCodes } from "./languages.js";
import rules from "../../../shared/space-rules.json" with { type: "json" };
import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next";
import architecture from "./architecture.json" with { type: "json" };
import calibration from "./calibration.json" with { type: "json" };
import canvas from "./canvas.json" with { type: "json" };
import connections from "./connections.json" with { type: "json" };
import create from "./create.json" with { type: "json" };
import delivery from "./delivery.json" with { type: "json" };
import diy from "./diy.json" with { type: "json" };
import draft from "./draft.json" with { type: "json" };
import editor from "./editor.json" with { type: "json" };
import errors from "../../../shared/api-errors.json" with { type: "json" };
import generationFields from "../../../shared/generation-fields.json" with { type: "json" };
import events from "../../../shared/job-events.json" with { type: "json" };
import facets from "../../../shared/furniture-facets.json" with { type: "json" };
import finishes from "./finishes.json" with { type: "json" };
import textureLabels from "../../../shared/texture-labels.json" with { type: "json" };
import furnitureKinds from "../../../shared/furniture-kinds.json" with { type: "json" };
import furnishing from "./furnishing.json" with { type: "json" };
import gaussian from "./gaussian.json" with { type: "json" };
import help from "./help.json" with { type: "json" };
import library from "./library.json" with { type: "json" };
import live from "./live.json" with { type: "json" };
import modelView from "./modelView.json" with { type: "json" };
import need from "../../../shared/furniture-needs.json" with { type: "json" };
import objects from "./objects.json" with { type: "json" };
import openings from "./openings.json" with { type: "json" };
import panels from "./panels.json" with { type: "json" };
import placement from "./placement.json" with { type: "json" };
import renders from "./renders.json" with { type: "json" };
import replacement from "./replacement.json" with { type: "json" };
import review from "./review.json" with { type: "json" };
import reviewHints from "../../../shared/review-diagnostics.json" with { type: "json" };
import roam from "./roam.json" with { type: "json" };
import shell from "./shell.json" with { type: "json" };
import stage from "../../../shared/job-stages.json" with { type: "json" };
import storage from "./storage.json" with { type: "json" };
import structure from "./structure.json" with { type: "json" };
import surfaceErrors from "../../../shared/surface-errors.json" with { type: "json" };
import surfaces from "./surfaces.json" with { type: "json" };
import tasks from "./tasks.json" with { type: "json" };
import tours from "./tours.json" with { type: "json" };
import utility from "./utility.json" with { type: "json" };
import validation from "./validation.json" with { type: "json" };
import versions from "./versions.json" with { type: "json" };
import workspace from "./workspace.json" with { type: "json" };

export const messages = {
  architecture,
  calibration,
  canvas,
  connections,
  create,
  delivery,
  diy,
  draft,
  editor,
  errors: { ...errors, ...generationFields },
  events,
  facets,
  finishes: { ...finishes, ...textureLabels },
  furnishing,
  furnitureKinds,
  gaussian,
  help,
  library,
  live,
  modelView,
  need,
  objects,
  openings,
  panels,
  placement,
  renders,
  replacement,
  review,
  reviewHints,
  roam,
  shell,
  stage,
  storage,
  structure,
  surfaceErrors,
  surfaces,
  tasks,
  tours,
  utility,
  validation,
  versions,
  workspace,
};
const storageKey = "layoutsculpt.language";

function initialLanguage() {
  try {
    const saved = globalThis.localStorage?.getItem(storageKey);
    return languageCodes.includes(saved) ? saved : defaultLanguage;
  } catch {
    return defaultLanguage;
  }
}

function resourcesFor(language) {
  return Object.fromEntries(
    Object.entries(messages).map(([section, entries]) => [
      section,
      Object.fromEntries(
        Object.entries(entries).map(([key, pair]) => [key, pair[language]]),
      ),
    ]),
  );
}

export const i18n = createInstance();
i18n.use(initReactI18next).init({
  lng: initialLanguage(),
  supportedLngs: languageCodes,
  fallbackLng: defaultLanguage,
  resources: Object.fromEntries(
    languageCodes.map((code) => [code, { translation: resourcesFor(code) }]),
  ),
  interpolation: { escapeValue: false, defaultVariables: { limits: rules } },
  initAsync: false,
});

export function changeLanguage(language) {
  if (!languageCodes.includes(language)) return;
  try {
    localStorage.setItem(storageKey, language);
  } catch {
    // In-memory switching remains available.
  }
  return i18n.changeLanguage(language);
}

function syncDocument() {
  document.documentElement.lang = languages[i18n.language].tag;
  document.title = i18n.t("shell.title");
  const description = document.querySelector('meta[name="description"]');
  if (description) description.content = i18n.t("shell.description");
}

if (typeof document !== "undefined") {
  syncDocument();
  i18n.on("languageChanged", syncDocument);
}

// Read shared label tables in the active language, including after a live switch.
// Their keys are also used for validation and stored model types.
export function localizedLabels(keys) {
  const labels = {};
  for (const [id, key] of Object.entries(keys)) {
    Object.defineProperty(labels, id, {
      enumerable: true,
      get: () => i18n.t(key),
    });
  }
  return labels;
}

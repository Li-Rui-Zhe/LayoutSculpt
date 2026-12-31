import { limitText } from "../text.js";
import { useTranslation } from "react-i18next";
import { useRef, useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import {
  exteriorDescriptionLimit,
  interiorExteriors,
} from "../hooks/interiorDraft.js";
import { displayBrief, homeStyles } from "./roamRooms.js";

export default function RoamStyleFields({
  brief,
  updateBrief,
  busy,
  hasBrief,
  styleChanged,
}) {
  const { t } = useTranslation();
  const { prompt, exterior, exteriorDescription } = brief;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const customPrompt = useRef("");
  const selectedStyle = brief.stylePreset || "custom";
  return (
    <>
      <div className="roam-style-heading">
        <label htmlFor="roam-style">{t("roam.style")}</label>
        <button
          type="button"
          className="text-button"
          aria-expanded={settingsOpen}
          aria-controls="roam-settings"
          onClick={() => setSettingsOpen(!settingsOpen)}
        >
          <SlidersHorizontal size={14} />{" "}
          {settingsOpen ? t("roam.collapse") : t("roam.settings")}
        </button>
      </div>
      <select
        id="roam-style"
        value={selectedStyle}
        disabled={!!busy}
        onChange={(event) => {
          const next = homeStyles[event.target.value];
          if (next) {
            if (selectedStyle === "custom") customPrompt.current = prompt;
            updateBrief({ stylePreset: event.target.value, prompt: next });
          } else {
            updateBrief({ stylePreset: undefined, prompt: customPrompt.current });
            setSettingsOpen(true);
            requestAnimationFrame(() =>
              document.getElementById("roam-prompt")?.focus(),
            );
          }
        }}
      >
        {Object.keys(homeStyles).map((name) => (
          <option key={name} value={name}>
            {t("roam." + name)}
          </option>
        ))}
        <option value="custom">{t("roam.customPrompt")}</option>
      </select>
      {styleChanged && <p>{t("roam.changed")}</p>}
      <div className="roam-brief" id="roam-settings" hidden={!settingsOpen}>
        <label htmlFor="roam-prompt">{t("roam.brief")}</label>
        <textarea
          id="roam-prompt"
          value={displayBrief(brief, t)}
          onChange={(e) => {
            updateBrief({
              stylePreset: undefined,
              prompt: limitText(e.target.value, 1200),
            });
          }}
          rows={5}
          disabled={busy === "batch" || busy === "submit"}
        />
        <label htmlFor="roam-exterior">{t("roam.exterior")}</label>
        <select
          id="roam-exterior"
          value={exterior}
          onChange={(e) => {
            updateBrief({ exterior: e.target.value });
          }}
          disabled={busy === "batch" || busy === "submit"}
        >
          {Object.keys(interiorExteriors).map((value) => (
            <option key={value} value={value}>
              {t("roam." + value)}
            </option>
          ))}
        </select>
        {exterior === "custom" && (
          <input
            id="roam-exterior-description"
            type="text"
            aria-label={t("roam.customView")}
            value={exteriorDescription}
            onChange={(e) => {
              updateBrief({ exteriorDescription: limitText(e.target.value, exteriorDescriptionLimit) });
            }}
            placeholder={t("roam.example")}
            disabled={busy === "batch" || busy === "submit"}
          />
        )}
      </div>
      {!hasBrief && !settingsOpen && (
        <button
          type="button"
          className="text-button"
          onClick={() => {
            setSettingsOpen(true);
            requestAnimationFrame(() =>
              document
                .getElementById(
                  !prompt.trim() ? "roam-prompt" : "roam-exterior-description",
                )
                ?.focus(),
            );
          }}
        >
          {!prompt.trim() ? t("roam.requireBrief") : t("roam.requireView")}
        </button>
      )}
    </>
  );
}

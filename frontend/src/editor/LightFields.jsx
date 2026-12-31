import { limitText } from "../text.js";
import { useTranslation } from "react-i18next";
import { lightNames } from "./geometry.js";
import LightGroupControls from "./LightGroupControls.jsx";

export default function LightFields({
  item,
  index,
  document,
  patch,
  renderNumber,
  setLibraryOpen,
  onCommit,
}) {
  const { t } = useTranslation();
  return (
    <>
      <button
        className="secondary-button browse-lighting"
        onClick={() => setLibraryOpen("lighting")}
      >
        {t("furnishing.browseLightingLibrary")}
      </button>
      <div className="edit-number-grid">
        {renderNumber(t("furnishing.lightSourceHeight"), "elevation", 0.3, 4.5)}
        {renderNumber(t("editor.brightness"), "lumens", 0, 3000, "lm")}
      </div>
      <label className="edit-label">
        {t("furnishing.colorTemperature")}
        <select
          aria-label={t("furnishing.colorTemperature")}
          value={item.temperature}
          onChange={(e) => patch({ temperature: Number(e.target.value) })}
        >
          <option value={2700}>{t("furnishing.value2700KWarmYellow")}</option>
          <option value={3000}>{t("furnishing.value3000KWarmWhite")}</option>
          <option value={4000}>{t("furnishing.value4000KNatural")}</option>
          <option value={6500}>{t("furnishing.value6500KCoolWhite")}</option>
        </select>
      </label>
      <label className="edit-label">
        {t("furnishing.lightSwitch")}
        <select
          aria-label={t("furnishing.lightSwitch")}
          value={item.enabled ? "on" : "off"}
          onChange={(e) => patch({ enabled: e.target.value === "on" })}
        >
          <option value="on">{t("furnishing.onAtNight")}</option>
          <option value="off">{t("furnishing.off")}</option>
        </select>
      </label>
      <p className="field-note">
        {t("furnishing.artificialLightsAreOffByDay")}
      </p>
      <details className="inspector-group">
        <summary>{t("furnishing.lightDetails")}</summary>
        <label className="edit-label">
          {t("furnishing.lightName")}
          <input
            aria-label={t("furnishing.lightName")}
            value={item.name}
            onChange={(e) => patch({ name: limitText(e.target.value, 60) })}
          />
        </label>
        <label className="edit-label">
          {t("furnishing.lightType")}
          <select
            aria-label={t("furnishing.lightType")}
            value={item.kind}
            onChange={(e) => patch({ kind: e.target.value })}
          >
            {Object.entries(lightNames).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </details>
      <LightGroupControls
        document={document}
        index={index}
        onCommit={onCommit}
      />
    </>
  );
}

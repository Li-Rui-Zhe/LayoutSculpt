import { useTranslation } from "react-i18next";
import {
  DEFAULT_WALL_LENGTH,
  placementPreset,
  placementName,
} from "./architecturePlacement.js";
import NumberField from "./NumberField.jsx";

export default function ArchitecturePlacementBar({
  placement,
  result,
  onChange,
  onConfirm,
  onCancel,
  busy,
}) {
  const { t } = useTranslation();
  const preset = placementPreset(placement.configuration);
  const field = (label, key, min, max, unit = "m") => (
    <NumberField
      label={label}
      value={
        placement.configuration[key] ??
        (key === "length"
          ? DEFAULT_WALL_LENGTH
          : key === "width" || key === "bottom"
            ? preset.opening[key]
            : preset[key])
      }
      min={min}
      max={max}
      unit={unit}
      onCommit={(value) => {
        onChange({
          configuration: { ...placement.configuration, [key]: value },
        });
        return true;
      }}
    />
  );
  return (
    <section
      className="architecture-placement-bar"
      aria-label={
        preset.light
          ? t("editor.lightPlacement")
          : t("editor.architecturalElementPlacement")
      }
      data-valid={result.valid}
    >
      <div>
        <strong>
          {t("editor.placeObject", { name: placementName(preset) })}
        </strong>
        <p role="status">{result.message}</p>
      </div>
      <fieldset disabled={busy}>
        {preset.light ? (
          <>
            {field(t("editor.lightHeightAboveFloor"), "elevation", 0.3, 4.5)}
            {field(t("editor.brightness"), "lumens", 0, 3000, "lm")}
          </>
        ) : (
          <>
            {field(
              preset.opening
                ? t("editor.placementWidth")
                : t("editor.placementLength"),
              preset.opening ? "width" : "length",
              0.1,
              preset.opening ? 60 : 30,
            )}
            {preset.opening?.kind === "window" &&
              field(t("editor.sillHeight"), "bottom", 0, 3)}
            {field(
              t("editor.placementHeight"),
              "height",
              preset.opening ? 0.1 : 0.3,
              4.5,
            )}
          </>
        )}
        {!preset.opening && !preset.light && (
          <button
            onClick={() =>
              onChange({ rotation: (placement.rotation + 90) % 360 })
            }
          >
            {t("editor.rotatePlacement", { degrees: placement.rotation })}
          </button>
        )}
        <button onClick={() => onConfirm()} disabled={!result.valid}>
          {t("editor.confirmPlacement")}
        </button>
        <button onClick={onCancel}>{t("editor.cancelPlacement")}</button>
      </fieldset>
    </section>
  );
}

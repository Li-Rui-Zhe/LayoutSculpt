import { useTranslation } from "react-i18next";
import { BrickWall, DoorOpen, PanelsTopLeft, Route, Plus } from "lucide-react";
import { architectureItems } from "../library/architectureCatalog.js";
import { architectureLabel } from "../library/architectureLabels.js";
import "./architecturePicker.css";

export function architectureChoices(tool) {
  return architectureItems.filter((p) =>
    tool === "walls"
      ? !p.opening
      : tool === "passages"
        ? p.opening?.kind === "passage"
        : tool === "openings"
          ? p.opening && p.opening.kind !== "passage"
          : false,
  );
}

export default function ArchitecturePicker({
  tool,
  onChoose,
  replace = false,
  kind = null,
}) {
  const { t, i18n } = useTranslation();
  const labelFor = (item) => architectureLabel(item, i18n.language);
  const items = architectureChoices(tool).filter(
    (p) => !kind || p.opening?.kind === kind,
  );
  if (replace)
    return (
      <label className="edit-label">
        {t("architecture.chooseStyle")}
        <select
          aria-label={t("architecture.switch")}
          value=""
          onChange={(e) => onChoose(e.target.value)}
        >
          <option value="" disabled>
            {t("architecture.keepPosition")}
          </option>
          {items.map((p) => (
            <option key={p.id} value={p.id}>
              {labelFor(p).name}
            </option>
          ))}
        </select>
      </label>
    );
  return (
    <section
      className="editor-architecture-picker"
      aria-label={t("architecture.picker")}
    >
      <p className="field-note">
        {tool === "walls"
          ? t("architecture.pickerWall")
          : t("architecture.pickerOpening")}
      </p>
      <div className="editor-architecture-grid">
        {items.map((p) => {
          const Icon =
            p.opening?.kind === "door"
              ? DoorOpen
              : p.opening?.kind === "window"
                ? PanelsTopLeft
                : p.opening
                  ? Route
                  : BrickWall;
          return (
            <button
              type="button"
              key={p.id}
              onClick={() => onChoose(p.id)}
              title={labelFor(p).description}
            >
              <Icon size={21} />
              <strong>{labelFor(p).name}</strong>
              <small>
                {p.opening
                  ? t("architecture.openingDimensions", {
                      width: p.opening.width,
                      height: p.height,
                    })
                  : t("architecture.wallDimensions", {
                      height: p.height,
                      thickness: p.thickness,
                    })}
              </small>
              <Plus size={12} className="architecture-add-mark" />
            </button>
          );
        })}
      </div>
    </section>
  );
}

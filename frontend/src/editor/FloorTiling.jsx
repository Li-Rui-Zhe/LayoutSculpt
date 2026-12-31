import { useTranslation } from "react-i18next";
import NumberField from "./NumberField.jsx";
export default function FloorTiling({ room, onChange }) {
  const { t } = useTranslation();
  return (
    <details className="edit-advanced">
      <summary>{t("editor.tileSizeAndJoints")}</summary>
      <label className="edit-label">
        {t("editor.layingMethod")}
        <select
          aria-label={t("editor.floorLayingMethod")}
          value={room.floor_pattern || "texture"}
          onChange={(e) => onChange("floor_pattern", e.target.value)}
        >
          <option value="texture">{t("editor.originalTexture")}</option>
          <option value="tiles">{t("editor.useRealTileDimensions")}</option>
        </select>
      </label>
      {room.floor_pattern === "tiles" && (
        <>
          <p className="field-note">
            {t("editor.laysRectangularTilesInStraightRows")}
          </p>
          <div className="edit-number-grid">
            <NumberField
              label={t("editor.tileWidth")}
              value={room.floor_tile_width ?? 0.6}
              min={0.05}
              max={3}
              onCommit={(v) => onChange("floor_tile_width", v)}
            />
            <NumberField
              label={t("editor.tileDepth")}
              value={room.floor_tile_depth ?? 0.6}
              min={0.05}
              max={3}
              onCommit={(v) => onChange("floor_tile_depth", v)}
            />
            <NumberField
              label={t("editor.jointWidth")}
              value={(room.floor_grout ?? 0.003) * 1000}
              min={0}
              max={20}
              unit="mm"
              onCommit={(v) => onChange("floor_grout", v / 1000)}
            />
          </div>
          <label className="edit-label">
            {t("editor.groutColor")}
            <select
              aria-label={t("editor.groutColor")}
              value={room.floor_grout_color || "#b9b5ad"}
              onChange={(e) => onChange("floor_grout_color", e.target.value)}
            >
              <option value="#b9b5ad">{t("editor.warmGray")}</option>
              <option value="#e5e1d9">{t("editor.ivory")}</option>
              <option value="#6f706c">{t("editor.darkGray")}</option>
              <option value="#cbb99d">{t("editor.sand")}</option>
            </select>
          </label>
        </>
      )}
    </details>
  );
}

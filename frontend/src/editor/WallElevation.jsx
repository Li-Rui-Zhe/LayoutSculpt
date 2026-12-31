import { materialLabel } from "../materials/labels.js";
import { useTranslation } from "react-i18next";
import NumberField from "./NumberField.jsx";
import { materials, materialCategories } from "../catalog.js";
import { wallLength } from "./geometry.js";
import { nextWallFinish } from "./designTools.js";

export default function WallElevation({ wall, openings, onChange }) {
  const { t, i18n } = useTranslation();
  const length = wallLength(wall),
    regions = wall.finish_regions || [];
  const available = nextWallFinish(wall);
  const change = (index, key, value) =>
    onChange(regions.map((r, i) => (i === index ? { ...r, [key]: value } : r)));
  return (
    <details className="edit-advanced">
      <summary>{t("structure.wallAccentsElevation")}</summary>
      <p>{t("structure.positionPanelsWainscotingOrFeatureFinishes")}</p>
      <svg
        viewBox={`-.1 -.1 ${length + 0.2} ${wall.height + 0.2}`}
        style={{ width: "100%", maxHeight: 180, background: "#eeeee6" }}
        aria-label={t("structure.wallElevationDiagram")}
      >
        {regions.map((r, i) => (
          <g key={i}>
            <rect
              x={r.offset}
              y={wall.height - r.bottom - r.height}
              width={r.width}
              height={r.height}
              fill={
                materials.find((m) => m.id === r.material)?.color || "#b5a68a"
              }
              stroke="#6f846e"
              strokeWidth=".015"
            />
            <text
              x={r.offset + 0.08}
              y={wall.height - r.bottom - 0.08}
              fontSize=".13"
            >
              {i + 1} · {r.side === "left" ? "A" : "B"}
            </text>
          </g>
        ))}
        {openings
          .filter((o) => o.wall_id === wall.id)
          .map((o, i) => (
            <rect
              key={i}
              x={o.offset}
              y={wall.height - o.bottom - o.height}
              width={o.width}
              height={o.height}
              fill="#fff"
              stroke="#5c8c96"
              strokeWidth=".025"
            />
          ))}
      </svg>
      {regions.map((r, i) => (
        <div className="wall-region" key={i}>
          <strong>
            {t("structure.finishArea")} {i + 1}
          </strong>
          <label>
            {t("structure.wallSide")}
            <select
              value={r.side}
              onChange={(e) => change(i, "side", e.target.value)}
            >
              <option value="left">{t("structure.sideA")}</option>
              <option value="right">{t("structure.sideB")}</option>
            </select>
          </label>
          {[
            ["offset", t("structure.fromStart"), 0, length],
            ["width", t("structure.areaWidth"), 0.05, length],
            ["bottom", t("structure.baseHeight"), 0, wall.height],
            ["height", t("structure.areaHeight"), 0.05, wall.height],
          ].map(([key, label, min, max]) => (
            <NumberField
              key={key}
              label={label}
              value={r[key]}
              min={min}
              max={max}
              onCommit={(v) => change(i, key, v)}
            />
          ))}
          <label>
            {t("structure.finishMaterial")}
            <select
              value={r.material}
              onChange={(e) => change(i, "material", e.target.value)}
            >
              {materials
                .filter((m) => materialCategories.walls.includes(m.id))
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {materialLabel(m, i18n.language).name}
                  </option>
                ))}
            </select>
          </label>
          {(r.offset + r.width > length + 0.001 ||
            r.bottom + r.height > wall.height + 0.001) && (
            <p role="alert">
              {t("structure.finishExceedsWallBoundariesReduceIts")}
            </p>
          )}
          <button
            onClick={() => onChange(regions.filter((_, index) => index !== i))}
          >
            {t("structure.deleteFinishArea")}
          </button>
        </div>
      ))}
      <button
        disabled={regions.length >= 8 || !available}
        onClick={() => onChange([...regions, available])}
      >
        {t("structure.addLocalFinish")}
      </button>
    </details>
  );
}

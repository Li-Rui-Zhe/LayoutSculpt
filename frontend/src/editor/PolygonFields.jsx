import rules from "../../../shared/space-rules.json" with { type: "json" };
import { useTranslation } from "react-i18next";
import { Plus, Trash2 } from "lucide-react";
import NumberField from "./NumberField.jsx";
import { clone, round } from "./geometry.js";

export default function PolygonFields({ points, onChange, max = rules.maxRoomCorners }) {
  const { t } = useTranslation();
  return (
    <details className="edit-vertices">
      <summary>{t("openings.cornerCount", { number: points.length })}</summary>
      {points.map((point, index) => (
        <div className="vertex-row" key={index}>
          <span>{index + 1}</span>
          {["x", "y"].map((axis) => (
            <NumberField
              key={axis}
              label={t("openings.corner", {
                number: index + 1,
                axis: axis.toUpperCase(),
              })}
              value={point[axis]}
              onCommit={(value) => {
                const next = clone(points);
                next[index][axis] = value;
                return onChange(next);
              }}
            />
          ))}
          <button
            aria-label={t("openings.addCornerAfter", { number: index + 1 })}
            title={t("openings.addCornerAtMidpoint")}
            disabled={points.length >= max}
            onClick={() => {
              const next = clone(points),
                b = points[(index + 1) % points.length];
              next.splice(index + 1, 0, {
                x: round((point.x + b.x) / 2),
                y: round((point.y + b.y) / 2),
              });
              onChange(next);
            }}
          >
            <Plus size={12} />
          </button>
          <button
            aria-label={t("openings.deleteCorner", { number: index + 1 })}
            title={t("openings.deleteCornerLabel")}
            disabled={points.length <= 3}
            onClick={() => onChange(points.filter((_, i) => i !== index))}
          >
            <Trash2 size={12} />
          </button>
        </div>
      ))}
      <p className="field-note">{t("openings.addCornersToAnyEdgeKeep")}</p>
    </details>
  );
}

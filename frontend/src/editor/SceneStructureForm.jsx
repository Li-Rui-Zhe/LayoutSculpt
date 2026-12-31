import rules from "../../../shared/space-rules.json" with { type: "json" };
import { useTranslation } from "react-i18next";
import { useState } from "react";
import { round } from "./geometry.js";

export default function SceneStructureForm({
  type,
  origin,
  onCreate,
  onCancel,
}) {
  const { t } = useTranslation();
  const [points, setPoints] = useState(() =>
    (type === "walls"
      ? [
          { x: origin.x - 0.5, y: origin.y },
          { x: origin.x + 0.5, y: origin.y },
        ]
      : [
          { x: origin.x - 0.5, y: origin.y - 0.5 },
          { x: origin.x + 0.5, y: origin.y - 0.5 },
          { x: origin.x + 0.5, y: origin.y + 0.5 },
          { x: origin.x - 0.5, y: origin.y + 0.5 },
        ]
    ).map((p) => ({ x: String(round(p.x)), y: String(round(p.y)) })),
  );
  return (
    <form
      className="scene-structure-form"
      aria-label={
        type === "walls" ? t("structure.add3DWall") : t("structure.add3DSpace")
      }
      onSubmit={(event) => {
        event.preventDefault();
        onCreate(points.map((p) => ({ x: Number(p.x), y: Number(p.y) })));
      }}
    >
      <p>
        {t("structure.enterCoordinates", {
          target:
            type === "walls"
              ? t("structure.wallEndpoints")
              : t("structure.spaceBoundary"),
        })}
      </p>
      {points.map((point, index) => (
        <div className="scene-point-row" key={index}>
          <span>
            {type === "walls"
              ? index
                ? t("openings.end")
                : t("openings.start")
              : t("structure.corner", { number: index + 1 })}
          </span>
          {["x", "y"].map((axis) => (
            <label key={axis}>
              {axis.toUpperCase()}
              <input
                aria-label={t("structure.coordinate", {
                  label:
                    type === "walls"
                      ? index
                        ? t("openings.end")
                        : t("openings.start")
                      : t("structure.corner", { number: index + 1 }),
                  axis: axis.toUpperCase(),
                })}
                type="number"
                required
                min={-60}
                max={60}
                step="any"
                value={point[axis]}
                onChange={(e) =>
                  setPoints((values) =>
                    values.map((v, i) =>
                      i === index ? { ...v, [axis]: e.target.value } : v,
                    ),
                  )
                }
              />
            </label>
          ))}
        </div>
      ))}
      {type === "rooms" && (
        <div className="scene-form-actions">
          <button
            type="button"
            disabled={points.length >= rules.maxRoomCorners}
            onClick={() => setPoints((v) => [...v, { ...v.at(-1) }])}
          >
            {t("structure.addCorner")}
          </button>
          <button
            type="button"
            disabled={points.length <= 3}
            onClick={() => setPoints((v) => v.slice(0, -1))}
          >
            {t("structure.removeLastPoint")}
          </button>
        </div>
      )}
      <div className="scene-form-actions">
        <button type="submit">{t("openings.confirmAddition")}</button>
        <button type="button" onClick={onCancel}>
          {t("gaussian.cancel")}
        </button>
      </div>
    </form>
  );
}

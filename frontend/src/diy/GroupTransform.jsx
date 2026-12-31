import { useTranslation } from "react-i18next";
import { useState } from "react";
import NumberField from "../editor/NumberField.jsx";
import { normalizeGroup, transformPartGroup } from "./partGroups.js";

export default function GroupTransform({ design, group, onCommit, onError }) {
  const { t } = useTranslation();
  const [offset, setOffset] = useState({ x: 0, y: 0, z: 0 }),
    [angle, setAngle] = useState(15),
    [scale, setScale] = useState(100);
  const path = normalizeGroup(group);
  const ancestors = path.split("/").map((_, i) =>
    path
      .split("/")
      .slice(0, i + 1)
      .join("/"),
  );
  const [scope, setScope] = useState(path);
  const target = ancestors.includes(scope) ? scope : path;
  const apply = (operation, value) => {
    try {
      onCommit(transformPartGroup(design, target, operation, value));
      onError("");
    } catch (e) {
      onError(e.message);
    }
  };
  return (
    <details className="edit-advanced">
      <summary>{t("diy.moveRotateAndScaleGroup")}</summary>
      <label>
        {t("diy.transformLevel")}
        <select
          aria-label={t("diy.groupLevelToTransform")}
          value={target}
          onChange={(e) => setScope(e.target.value)}
        >
          {ancestors.map((g) => (
            <option key={g}>{g}</option>
          ))}
        </select>
      </label>
      <p className="field-note">{t("diy.includesAllSubgroupsAtThisLevel")}</p>
      <div className="edit-number-grid">
        {[
          ["x", t("diy.horizontalOffset")],
          ["y", t("diy.depthOffset")],
          ["z", t("diy.verticalOffset")],
        ].map(([key, label]) => (
          <NumberField
            key={key}
            label={t("diy.group", { transform: label })}
            value={offset[key]}
            min={-6}
            max={6}
            onCommit={(v) => setOffset((p) => ({ ...p, [key]: v }))}
          />
        ))}
      </div>
      <button
        className="secondary-button"
        onClick={() => apply("move", offset)}
      >
        {t("diy.moveGroup")}
      </button>
      <NumberField
        label={t("diy.groupRotationAngle")}
        unit="°"
        min={-360}
        max={360}
        value={angle}
        onCommit={setAngle}
      />
      <button
        className="secondary-button"
        onClick={() => apply("rotate", angle)}
      >
        {t("diy.rotateGroup")}
      </button>
      <NumberField
        label={t("diy.groupScale")}
        unit="%"
        min={10}
        max={300}
        value={scale}
        onCommit={setScale}
      />
      <button
        className="secondary-button"
        onClick={() => apply("scale", scale / 100)}
      >
        {t("diy.scaleGroup")}
      </button>
    </details>
  );
}

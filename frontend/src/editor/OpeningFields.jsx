import { useTranslation } from "react-i18next";
import { wallLength } from "./geometry.js";
import ArchitecturePicker from "./ArchitecturePicker.jsx";
import NumberField from "./NumberField.jsx";

export default function OpeningFields({
  item,
  document,
  patch,
  renderNumber,
  replaceArchitecture,
  openingChoices,
  setWallId,
  labelFor,
}) {
  const { t } = useTranslation();
  const wall = document.layout.walls.find((w) => w.id === item.wall_id);
  return (
    <>
      <ArchitecturePicker
        tool={item.kind === "passage" ? "passages" : "openings"}
        kind={item.kind}
        replace
        onChoose={replaceArchitecture}
      />
      {item.kind === "door" && (
        <>
          <label className="edit-label">
            {t("openings.doorStyle")}
            <select
              aria-label={t("openings.doorStyle")}
              value={item.door_style || "hinged"}
              onChange={(e) => patch({ door_style: e.target.value })}
            >
              <option value="hinged">{t("openings.singleHingedDoor")}</option>
              <option value="double">{t("openings.doubleHingedDoor")}</option>
              <option value="sliding">{t("openings.doubleSlidingDoor")}</option>
            </select>
          </label>
          <label className="edit-label">
            {t("openings.doorMaterial")}
            <select
              aria-label={t("openings.doorMaterial")}
              value={item.door_material || "wood"}
              onChange={(e) => patch({ door_material: e.target.value })}
            >
              <option value="wood">{t("openings.woodDoor")}</option>
              <option value="glass">{t("openings.glassDoor")}</option>
            </select>
          </label>
        </>
      )}
      {item.kind === "window" && (
        <>
          <label className="edit-label">
            {t("openings.windowStyle")}
            <select
              aria-label={t("openings.windowStyle")}
              value={item.window_style || "fixed"}
              onChange={(e) => patch({ window_style: e.target.value })}
            >
              <option value="fixed">{t("openings.fixedWindow")}</option>
              <option value="casement">{t("openings.doubleCasement")}</option>
              <option value="sliding">
                {t("openings.doubleSlidingWindow")}
              </option>
            </select>
          </label>
          <label className="edit-label">
            {t("openings.glassType")}
            <select
              aria-label={t("openings.glassType")}
              value={item.glass_type || "clear"}
              onChange={(e) => patch({ glass_type: e.target.value })}
            >
              <option value="clear">{t("openings.clearGlass")}</option>
              <option value="frosted">{t("openings.frostedGlass")}</option>
            </select>
          </label>
        </>
      )}
      <label className="edit-label">
        {t("openings.type")}
        <select
          value={item.kind}
          onChange={(e) =>
            patch(
              e.target.value === "window"
                ? { kind: "window" }
                : { kind: e.target.value, bottom: 0 },
            )
          }
        >
          {Object.entries(openingChoices).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label className="edit-label">
        {t("openings.hostWall")}
        <select
          value={item.wall_id}
          onChange={(e) => {
            const wallId = e.target.value;
            if (patch({ wall_id: wallId, offset: 0 }) === true)
              setWallId(wallId);
          }}
        >
          {document.layout.walls.map((w, index) => (
            <option
              value={w.id}
              key={w.id}
              disabled={w.edit_locked || w.load_bearing || w.boundary_type === "glass_railing"}
            >
              {labelFor(w, "walls", index)}
            </option>
          ))}
        </select>
      </label>
      <div className="edit-number-grid">
        {renderNumber(
          t("openings.fromWallStart"),
          "offset",
          0,
          wall ? Math.min(60, Math.max(0, wallLength(wall) - item.width)) : 60,
        )}
        {renderNumber(
          t("openings.openingWidth"),
          "width",
          0.1,
          wall ? Math.min(60, Math.max(0.1, wallLength(wall) - item.offset)) : 60,
        )}
        {renderNumber(
          t("openings.openingHeight"),
          "height",
          0.1,
          wall ? Math.max(0.1, wall.height - (item.bottom || 0)) : 4.5,
        )}
        {item.kind === "window" &&
          renderNumber(
            t("editor.sillHeight"),
            "bottom",
            0,
            wall ? Math.min(3, Math.max(0, wall.height - item.height)) : 3,
          )}
      </div>
      {item.kind === "door" && (
        <details className="inspector-group">
          <summary>{t("openings.doorLeafAndSwing")}</summary>
          <label className="edit-label">
            {t("openings.doorLeaf")}
            <select
              aria-label={t("openings.doorLeaf")}
              value={item.door_leaf === false ? "off" : "on"}
              onChange={(e) => patch({ door_leaf: e.target.value === "on" })}
            >
              <option value="on">{t("openings.installDoorLeaf")}</option>
              <option value="off">{t("openings.openingOnly")}</option>
            </select>
          </label>
          {item.door_leaf !== false && item.door_style === "sliding" && (
            <p className="field-note">
              {t("openings.slidingDoorsFollowATrackWithout")}
            </p>
          )}
          {item.door_leaf !== false && item.door_style !== "sliding" && (
            <>
              {item.door_style !== "double" && (
                <label className="edit-label">
                  {t("openings.hingeSide")}
                  <select
                    aria-label={t("openings.hingeSide")}
                    value={item.hinge || "start"}
                    onChange={(e) => patch({ hinge: e.target.value })}
                  >
                    <option value="start">{t("openings.nearWallStart")}</option>
                    <option value="end">{t("openings.nearWallEnd")}</option>
                  </select>
                </label>
              )}
              <label className="edit-label">
                {t("openings.openingDirection")}
                <select
                  aria-label={t("openings.openingDirection")}
                  value={item.swing || "left"}
                  onChange={(e) => patch({ swing: e.target.value })}
                >
                  <option value="left">{t("openings.counterclockwise")}</option>
                  <option value="right">{t("openings.clockwise")}</option>
                </select>
              </label>
              <NumberField
                label={t("openings.openingAngle")}
                min={0}
                max={110}
                unit="°"
                value={item.angle ?? 90}
                onCommit={(v) => patch({ angle: v })}
              />
            </>
          )}
        </details>
      )}
      <p className="field-note">
        {item.kind === "passage"
          ? t("openings.openPassagesLeaveABareOpening")
          : t("openings.doorsAndWindowsMoveWithThe")}
      </p>
    </>
  );
}

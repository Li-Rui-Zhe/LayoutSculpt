import { useTranslation } from "react-i18next";
import { Plus } from "lucide-react";
import { boundaryNames, changeBoundary, isGlassBoundary } from "./balcony.js";
import { moveWall, wallFinishes, wallLength } from "./geometry.js";
import { wallSides } from "./designTools.js";
import ArchitecturePicker from "./ArchitecturePicker.jsx";
import NumberField from "./NumberField.jsx";
import SurfaceFinishPicker from "./SurfaceFinishPicker.jsx";
import SurfaceTransfer from "./SurfaceTransfer.jsx";
import DimensionCalibration from "./DimensionCalibration.jsx";
import WallElevation from "./WallElevation.jsx";

export default function WallFields({
  item,
  index,
  document,
  patch,
  renderNumber,
  draft,
  replaceArchitecture,
  commitParameter,
  setError,
  wallSide,
  setWallSide,
  surfaceClipboard,
  setSurfaceClipboard,
  onCalibrate,
  addOpening,
}) {
  const { t } = useTranslation();
  const sides = wallSides(item, document.layout.rooms);
  const changeWallPoint = (endpoint, axis, value) =>
    commitParameter(
      moveWall(
        draft.document,
        index,
        axis === "x" ? value - item[endpoint].x : 0,
        axis === "y" ? value - item[endpoint].y : 0,
        endpoint,
      ),
    );
  return (
    <>
      <ArchitecturePicker tool="walls" replace onChoose={replaceArchitecture} />
      <label className="edit-label">
        {t("structure.enclosureType")}
        <select
          aria-label={t("structure.enclosureType")}
          value={item.boundary_type || "wall"}
          onChange={(e) => {
            try {
              commitParameter(changeBoundary(document, index, e.target.value));
            } catch (error) {
              setError(error);
            }
          }}
        >
          {Object.entries(boundaryNames).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {item.boundary_type !== "wall" && item.boundary_type && (
        <p className="field-note">
          {t("structure.overallHeight")} {item.height.toFixed(2)} m ·
          {item.boundary_type === "glazing"
            ? t("structure.adjustTotalGlazingHeightAndThe")
            : t("structure.lowParapetsStartAt110")}{" "}
          {t("structure.checkInternalPartitionsAndSolidSide")}
        </p>
      )}
      {isGlassBoundary(item) && (
        <NumberField
          label={t("structure.glassBaseHeight")}
          value={item.sill_height || 0}
          min={0}
          max={Math.max(0, item.height - 0.05)}
          unit="m"
          onCommit={(value) => patch({ sill_height: value })}
        />
      )}
      <label className="edit-label">
        {t("structure.sideToFinish")}
        <select
          aria-label={t("structure.wallFinishSide")}
          value={wallSide}
          onChange={(e) => setWallSide(e.target.value)}
        >
          <option value="both">{t("structure.entireWallBothSides")}</option>
          <option value="left">
            {t("structure.sideALabel")} {sides[0]?.room}
          </option>
          <option value="right">
            {t("structure.sideBLabel")} {sides[1]?.room}
          </option>
        </select>
      </label>
      <SurfaceFinishPicker
        category="walls"
        disabled={isGlassBoundary(item) && !(item.sill_height > 0)}
        hint={
          isGlassBoundary(item)
            ? t("structure.finishAppliesOnlyToTheSolid")
            : wallSide === "both"
              ? t("structure.matchBothSidesAndClearIndividual")
              : t("structure.changeSideOnlyTheOtherSide", {
                  side: wallSide === "left" ? "A" : "B",
                })
        }
        value={
          wallSide === "both"
            ? item.wall_material
            : item[`material_${wallSide}`] || item.wall_material
        }
        onChange={(id) =>
          patch(
            wallSide === "both"
              ? { wall_material: id, material_left: null, material_right: null }
              : { [`material_${wallSide}`]: id },
          )
        }
      />
      <SurfaceTransfer
        document={document}
        type="walls"
        index={index}
        side={wallSide}
        clipboard={surfaceClipboard?.type === "walls" ? surfaceClipboard : null}
        onCopy={(value) => setSurfaceClipboard({ ...value, type: "walls" })}
        onCommit={draft.commit}
      />
      <details className="inspector-group">
        <summary>{t("structure.wallDimensionsAndPosition")}</summary>
        <label className="edit-label">
          {t("structure.wallType")}
          <select
            aria-label={t("structure.wallType")}
            value={item.exterior ? "exterior" : "interior"}
            onChange={(e) => patch({ exterior: e.target.value === "exterior" })}
          >
            <option value="interior">{t("structure.partition")}</option>
            <option value="exterior">{t("structure.exteriorWall")}</option>
          </select>
        </label>
        <div className="edit-number-grid">
          {renderNumber(t("structure.wallThickness"), "thickness", 0.06, 0.6)}
          {renderNumber(t("structure.wallHeight"), "height", 0.3, 4.5)}
          <small>{t("structure.adjustLowWallsAndBalconyParapets")}</small>
          {["start", "end"].flatMap((key) =>
            ["x", "y"].map((axis) => (
              <NumberField
                key={key + axis}
                label={`${key === "start" ? t("openings.start") : t("openings.end")} ${axis.toUpperCase()}`}
                value={item[key][axis]}
                onCommit={(value) => changeWallPoint(key, axis, value)}
              />
            )),
          )}
        </div>
        <p className="field-note">
          {t("structure.wallLength")} {wallLength(item).toFixed(2)}{" "}
          {t("structure.mDraggingAWallMovesConnected")}
        </p>
      </details>
      <details className="inspector-group">
        <summary>{t("structure.structureAndCalibration")}</summary>
        <label>
          <input
            type="checkbox"
            checked={!!item.load_bearing}
            onChange={(e) => patch({ load_bearing: e.target.checked })}
          />{" "}
          {t("structure.verifiedLoadBearingWall")}
        </label>
        {item.load_bearing && (
          <p className="workspace-note">
            {t("structure.markedLoadBearingConsultAProfessional")}
          </p>
        )}
        <DimensionCalibration
          key={item.id}
          document={document}
          wall={item}
          onApply={onCalibrate}
        />
        <label className="edit-label">
          {t("structure.baseWallFinish")}
          <select
            value={item.finish || "default"}
            aria-label={t("structure.baseWallFinish")}
            onChange={(e) =>
              patch({ finish: e.target.value, wall_material: null })
            }
          >
            {Object.entries(wallFinishes).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </details>
      <WallElevation
        wall={item}
        openings={document.layout.openings}
        onChange={(regions) => patch({ finish_regions: regions })}
      />
      <p className="field-note">
        {t("structure.manageDoorsAndWindowsUnderOpenings")}
      </p>
      <div className="edit-opening-add">
        {Object.entries({
          door: t("structure.addDoor"),
          window: t("structure.addWindow"),
        }).map(([kind, name]) => (
          <button
            key={kind}
            disabled={!document.layout.walls.length}
            onClick={() => addOpening(kind, item.id)}
          >
            <Plus size={12} />
            {name}
          </button>
        ))}
      </div>
    </>
  );
}

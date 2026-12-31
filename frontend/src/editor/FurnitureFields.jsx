import { limitText } from "../text.js";
import rules from "../../../shared/space-rules.json" with { type: "json" };
import { useTranslation } from "react-i18next";
import { Sparkles } from "lucide-react";
import { showerKinds } from "./showerPlacement.js";
import { furnitureNames } from "./geometry.js";
import { furnitureName } from "../library/furnitureName.js";
import FurnitureReplacement from "./FurnitureReplacement.jsx";
import RotationControl from "./RotationControl.jsx";
import FurnitureExtras from "./FurnitureExtras.jsx";
import { whiteFurnitureCatalog } from "../../../shared/white-model/templates.js";

export default function FurnitureFields({
  item,
  index,
  document,
  patch,
  renderNumber,
  draft,
  setError,
  setDiyOpen,
  isScene,
  previewRotation,
  finishRotation,
  cancelRotation,
  rotate,
}) {
  const { t } = useTranslation();
  const template = whiteFurnitureCatalog[item.white_template];
  function changeKind(kind) {
    patch({
      kind,
      name: item.auto_name ? furnitureNames[kind] : item.name,
      asset_id: null,
      source_asset_id: null,
      asset_family: null,
      panorama_asset: null,
      use_id: null,
      white_template: null,
      placement_surface: null,
    });
  }
  const canReplace = !template || template.catalog.length > 0;
  return (
    <>
      {canReplace && (
        <FurnitureReplacement
          document={draft.document}
          index={index}
          onCommit={(next) => {
            draft.commit(next, false);
            setError("");
          }}
        />
      )}
      {template && (
        <p className="field-note">
          {canReplace
            ? t("furnishing.autoFitIsAPreviewGenerate")
            : t("furnishing.noMatchingStylePreviewAndExport")}
        </p>
      )}
      {showerKinds.includes(item.kind) && (
        <label className="edit-label">
          {t("furnishing.showerType")}
          <select
            aria-label={t("furnishing.showerType")}
            value={item.kind}
            onChange={(e) => changeKind(e.target.value)}
          >
            <option value="shower">
              {t("furnishing.enclosedSolidBackPanel")}
            </option>
            <option value="shower_walk_in">
              {t("furnishing.walkInSingleGlassPanel")}
            </option>
            <option value="shower_open">
              {t("furnishing.openShowerheadAndDrain")}
            </option>
          </select>
          <span className="field-note">
            {t("furnishing.walkInAndOpenShowersUse")}
          </span>
        </label>
      )}
      {item.kind === "custom" && (
        <button
          className="diy-library-trigger"
          onClick={() =>
            setDiyOpen({
              mode: "edit",
              item,
            })
          }
        >
          <Sparkles size={14} />
          {t("furnishing.editDiyParts")}
        </button>
      )}
      <details className="inspector-group" open={isScene ? undefined : true}>
        <summary>{t("furnishing.rotationAndDirection")}</summary>
        <RotationControl
          key={item.edit_id || index}
          onPreview={previewRotation}
          onFinish={finishRotation}
          onCancel={cancelRotation}
          scene={isScene}
          value={item.rotation}
          onChange={rotate}
        />
      </details>
      <details className="inspector-group">
        <summary>{t("furnishing.dimensions")}</summary>
        <div className="edit-number-grid">
          {renderNumber(
            t("furnishing.furnitureWidth"),
            "width",
            rules.minSpan,
            rules.maxSpan,
          )}
          {renderNumber(
            t("furnishing.furnitureDepth"),
            "depth",
            rules.minSpan,
            rules.maxSpan,
          )}
          {renderNumber(
            t("furnishing.furnitureHeight"),
            "height",
            rules.minHeight,
            rules.maxHeight,
          )}
        </div>
      </details>
      <details className="inspector-group">
        <summary>{t("furnishing.positionAndElevation")}</summary>
        <div className="edit-number-grid">
          {renderNumber(t("furnishing.horizontalPosition"), "x", -60, 60)}
          {renderNumber(t("furnishing.verticalPosition"), "y", -60, 60)}
          {renderNumber(
            t("furnishing.heightAboveFloor"),
            "elevation",
            0,
            Math.min(rules.maxElevation, rules.maxTop - item.height),
          )}
        </div>
        <p className="field-note">
          {t("furnishing.coordinatesReferToTheCenterDimensions")}{" "}
          {item.kind === "wall_television" &&
            t("furnishing.aWallMountedTvCanSit")}
        </p>
      </details>
      <FurnitureExtras
        document={document}
        item={item}
        onApply={patch}
        onParentChange={(id) => patch({ parent_furniture_id: id })}
      />
      <details className="edit-vertices">
        <summary>{t("furnishing.nameTypeAndSpace")}</summary>
        <label className="edit-label">
          {t("furnishing.furnitureName")}
          <input
            aria-label={t("furnishing.furnitureName")}
            value={item.auto_name ? furnitureName(item) : item.name || ""}
            placeholder={furnitureNames[item.kind]}
            onChange={(e) =>
              patch({ name: limitText(e.target.value, 60), auto_name: false })
            }
          />
        </label>
        <label className="edit-label">
          {t("furnishing.furnitureType")}
          <select
            aria-label={t("furnishing.furnitureType")}
            disabled={item.kind === "custom" || !!item.asset_id}
            value={item.kind}
            onChange={(e) => changeKind(e.target.value)}
          >
            {item.kind === "custom" && (
              <option value="custom">{t("furnishing.customDiyAsset")}</option>
            )}
            {item.kind === "model" && (
              <option value="model">
                {item.white_template
                  ? t("furnishing.genericEquipment")
                  : t("furnitureKinds.model")}
              </option>
            )}
            {Object.entries(furnitureNames)
              .filter(([id]) => !["custom", "model"].includes(id))
              .map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
          </select>
        </label>
        <label className="edit-label">
          {t("furnishing.space")}
          <select
            value={item.room_id}
            onChange={(e) => patch({ room_id: e.target.value })}
          >
            {document.layout.rooms.map((room) => (
              <option key={room.id} value={room.id}>
                {room.name}
              </option>
            ))}
          </select>
        </label>
      </details>
    </>
  );
}

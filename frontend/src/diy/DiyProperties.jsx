import rules from "../../../shared/space-rules.json" with { type: "json" };
import { limitText } from "../text.js";
import { useTranslation } from "react-i18next";
import {
  Plus,
  Trash2,
  Copy,
  Undo2,
  Redo2,
  MousePointer2,
  SlidersHorizontal,
  Palette,
} from "lucide-react";
import NumberField from "../editor/NumberField.jsx";
import ColorDesigner from "./ColorDesigner.jsx";
import PartTree from "./PartTree.jsx";
import GroupTransform from "./GroupTransform.jsx";
import { categories, shapes, materialPresets } from "./design.js";

export function DiyProperties({
  versions,
  asset,
  history,
  baseline,
  partId,
  setPartId,
  setError,
  setNotice,
  busy,
  partSearch,
  setPartSearch,
  design,
  part,
  generating,
  commit,
  undo,
  redo,
  patchPart,
  inputValid,
  guard,
  addPart,
}) {
  const { t, i18n } = useTranslation();
  const partNumber = (label, key, min, max, unit = "m") => (
    <NumberField
      key={key}
      label={label}
      value={part[key]}
      disabled={part.edit_locked}
      min={min}
      max={max}
      unit={unit}
      onCommit={(value) => patchPart(key, value)}
    />
  );
  return (
    <aside
      className="diy-properties"
      aria-label={t("diy.furniturePartProperties")}
    >
      <div className="creative-panel-heading">
        <SlidersHorizontal size={16} />
        <h3>{t("diy.designProperties")}</h3>
      </div>
      {design && (
        <details className="diy-finish-panel">
          <summary>
            <Palette size={15} />
            {t("diy.materialsAndFinishes")}
          </summary>
          <ColorDesigner
            key={`${asset?.id || "draft"}:${baseline}`}
            design={design}
            partId={partId}
            disabled={busy || generating}
            onCommit={commit}
          />
        </details>
      )}
      {design && (
        <h3 className="diy-detail-heading">{t("diy.partsAndDimensions")}</h3>
      )}
      {!!versions.length && (
        <label>
          {t("diy.versionHistory")}
          <select
            aria-label={t("diy.restoreADiyVersion")}
            disabled={busy || generating}
            value=""
            onChange={(e) => {
              const v = versions.find(
                (v) => String(v.revision) === e.target.value,
              );
              if (v)
                guard(() => {
                  if (!commit(v.design)) return;
                  setNotice({
                    localKey: "diy.historicalDesignRestoredAsADraft",
                  });
                });
            }}
          >
            <option value="">{t("diy.selectAVersionToRestore")}</option>
            {versions.map((v) => (
              <option key={v.revision} value={v.revision}>
                {t("diy.revision")} {v.revision} ·{" "}
                {new Date(v.created_at).toLocaleString(i18n.language)}
              </option>
            ))}
          </select>
        </label>
      )}
      {!design ? (
        <div className="diy-inspector-empty">
          <div className="diy-inspector-symbol">
            <SlidersHorizontal size={26} strokeWidth={1.4} />
          </div>
          <h4>{t("diy.fineTuneTheDetails")}</h4>
          <p>{t("diy.createADesignToRefineEach")}</p>
          <ol>
            <li>
              <MousePointer2 size={17} />
              <div>
                <strong>{t("diy.selectAPart")}</strong>
                <span>{t("diy.clickItInThe3D")}</span>
              </div>
            </li>
            <li>
              <SlidersHorizontal size={17} />
              <div>
                <strong>{t("diy.adjustShapeAndSize")}</strong>
                <span>{t("diy.moveAndRotateToGetThe")}</span>
              </div>
            </li>
            <li>
              <Palette size={17} />
              <div>
                <strong>{t("diy.chooseYourMaterials")}</strong>
                <span>{t("diy.combineWoodFabricAndMetal")}</span>
              </div>
            </li>
          </ol>
        </div>
      ) : (
        <fieldset disabled={busy || generating}>
          <label>
            {t("diy.assetName")}
            <input
              aria-label={t("diy.diyAssetName")}
              value={design.name}
              onChange={(e) => {
                const name = limitText(e.target.value, 60);
                commit((d) => ({ ...d, name }));
              }}
            />
          </label>
          <label>
            {t("diy.assetCategory")}
            <select
              value={design.category}
              onChange={(e) =>
                commit((d) => ({ ...d, category: e.target.value }))
              }
            >
              {Object.entries(categories).map(([v, n]) => (
                <option key={v} value={v}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          {design.category === "wall_panel" && (
            <p>{t("diy.thisIsADecorativeElementSuch")}</p>
          )}
          <div className="diy-part-toolbar">
            <h4>
              {t("diy.parts")} {design.parts.length}/{rules.maxPartsPerAsset}
            </h4>
            <button
              aria-label={t("diy.addDiyPart")}
              disabled={design.parts.length >= rules.maxPartsPerAsset}
              onClick={addPart}
            >
              <Plus size={16} />
            </button>
            <button
              aria-label={t("diy.undoDiyEdit")}
              disabled={!history.past.length}
              onClick={undo}
            >
              <Undo2 size={16} />
            </button>
            <button
              aria-label={t("diy.redoDiyEdit")}
              disabled={!history.future.length}
              onClick={redo}
            >
              <Redo2 size={16} />
            </button>
          </div>
          <input
            type="search"
            aria-label={t("diy.searchParts")}
            placeholder={t("diy.searchDoorsHandlesTableLegs")}
            value={partSearch}
            onChange={(e) => setPartSearch(e.target.value)}
          />
          <PartTree
            parts={design.parts}
            query={partSearch}
            selected={partId}
            onSelect={(id) => {
              if (inputValid()) setPartId(id);
            }}
          />
          {part && (
            <div key={part.id} className="diy-part-fields">
              <label>
                <input
                  type="checkbox"
                  checked={!!part.edit_locked}
                  onChange={(e) => patchPart("edit_locked", e.target.checked)}
                />
                {t("diy.lockPart")}
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={!!part.edit_hidden}
                  onChange={(e) => patchPart("edit_hidden", e.target.checked)}
                />
                {t("diy.hideWhileEditingIncludeInExport")}
              </label>
              <label>
                {t("diy.partName")}
                <input
                  aria-label={t("diy.diyPartName")}
                  disabled={part.edit_locked}
                  value={part.name}
                  onChange={(e) => patchPart("name", limitText(e.target.value, 60))}
                />
              </label>
              <details>
                <summary>{t("diy.advancedGroupingAndLinkedEdits")}</summary>
                <label>
                  {t("diy.groupPath")}
                  <input
                    aria-label={t("diy.partGroupPath")}
                    disabled={part.edit_locked}
                    placeholder={t("diy.exampleChairSupports")}
                    value={part.edit_group || ""}
                    onChange={(e) => patchPart("edit_group", limitText(e.target.value, 120))}
                  />
                </label>
                {part.edit_group && (
                  <GroupTransform
                    design={design}
                    group={part.edit_group}
                    onCommit={commit}
                    onError={setError}
                  />
                )}
              </details>
              <label>
                {t("diy.partShape")}
                <select
                  aria-label={t("diy.diyPartShape")}
                  disabled={part.edit_locked}
                  value={part.shape}
                  onChange={(e) => patchPart("shape", e.target.value)}
                >
                  {Object.entries(shapes).map(([v, n]) => (
                    <option key={v} value={v}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <div className="edit-number-grid">
                {partNumber(t("diy.partWidth"), "width", 0.01, 6)}
                {partNumber(t("diy.partDepth"), "depth", 0.01, 6)}
                {partNumber(t("diy.partHeight"), "height", 0.01, 3)}
              </div>
              <details>
                <summary>
                  {t("diy.fineTunePositionOrientationAndFinish")}
                </summary>
                <div className="edit-number-grid">
                  {partNumber(t("diy.leftRightX"), "x", -6, 6)}
                  {partNumber(t("diy.frontBackY"), "y", -6, 6)}
                  {partNumber(t("diy.baseHeightZ"), "z", 0, 3)}
                  {partNumber(
                    t("diy.partOrientation"),
                    "rotation",
                    -360,
                    360,
                    "°",
                  )}
                  {partNumber(t("diy.roughness"), "roughness", 0, 1, "")}
                  {partNumber(t("diy.metallic"), "metallic", 0, 1, "")}
                </div>
              </details>
              <div className="diy-materials">
                <button
                  disabled={part.edit_locked}
                  onClick={() =>
                    commit((d) => {
                      const p = d.parts.find((p) => p.id === partId);
                      p.x = -p.x;
                      p.rotation = -p.rotation;
                      return d;
                    })
                  }
                >
                  {t("diy.mirrorHorizontally")}
                </button>
                <button
                  disabled={part.edit_locked || design.parts.length + 2 > rules.maxPartsPerAsset}
                  onClick={() =>
                    commit((d) => {
                      const p = d.parts.find((p) => p.id === partId);
                      for (let i = 1; i <= 2; i++)
                        d.parts.push({
                          ...p,
                          id: crypto.randomUUID(),
                          name: `${limitText(p.name, 58)} ${i + 1}`,
                          x: p.x + (p.width + 0.03) * i,
                        });
                      return d;
                    })
                  }
                >
                  {t("diy.horizontalArray3")}
                </button>
              </div>
              <p>{t("diy.materialPresetsColorAndFinish")}</p>
              <div
                className="diy-materials"
                aria-label={t("diy.partMaterialPreset")}
              >
                {materialPresets.map(({ name, ...material }) => (
                  <button
                    key={name}
                    title={name}
                    disabled={part.edit_locked}
                    aria-label={t("diy.applyMaterial", { material: name })}
                    onClick={() =>
                      commit((d) => {
                        Object.assign(
                          d.parts.find((p) => p.id === partId),
                          material,
                        );
                        return d;
                      })
                    }
                  >
                    <i style={{ background: material.color }} />
                    {name}
                  </button>
                ))}
              </div>
              <div className="diy-part-actions">
                <button
                  disabled={design.parts.length >= rules.maxPartsPerAsset}
                  onClick={() => {
                    const p = {
                      ...structuredClone(part),
                      id: crypto.randomUUID(),
                      name: t("diy.copy", { name: limitText(part.name, 55) }),
                    };
                    commit((d) => {
                      d.parts.push(p);
                      return d;
                    });
                    setPartId(p.id);
                  }}
                >
                  <Copy size={13} />
                  {t("diy.duplicatePart")}
                </button>
                <button
                  disabled={part.edit_locked || design.parts.length <= 1}
                  onClick={() => {
                    commit((d) => ({
                      ...d,
                      parts: d.parts.filter((p) => p.id !== part.id),
                    }));
                    setPartId(
                      design.parts.find((p) => p.id !== part.id)?.id || "",
                    );
                  }}
                >
                  <Trash2 size={13} />
                  {t("diy.deletePart")}
                </button>
              </div>
            </div>
          )}
          <p>{t("diy.dimensionsReferToThePartItself")}</p>
        </fieldset>
      )}
    </aside>
  );
}

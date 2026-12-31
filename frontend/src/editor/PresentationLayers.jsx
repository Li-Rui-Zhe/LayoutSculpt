import { useTranslation } from "react-i18next";
import NumberField from "./NumberField.jsx";
import AttachmentField from "./AttachmentField.jsx";
import { useState } from "react";

function LayerDetails({ layer, children }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        {layer.name}
        {layer.visible === false ? " " + t("editor.hidden") : ""}
      </summary>
      {open && children}
    </details>
  );
}

export default function PresentationLayers({ document, onChange, disabled }) {
  const { t } = useTranslation();
  const layers = document.layout.presentation_layers || [];
  if (!layers.length) return null;
  const update = (id, patch) =>
    onChange({
      ...document,
      layout: {
        ...document.layout,
        presentation_layers: layers.map((layer) =>
          layer.id === id ? { ...layer, ...patch } : layer,
        ),
      },
    });
  return (
    <details className="editor-tools-disclosure presentation-layers">
      <summary>
        {t("openings.decor")} {layers.length} {t("openings.groups")}
      </summary>
      <p>{t("openings.sampleFabricsAccessoriesAndCourtyardDecor")}</p>
      <p>{t("openings.linkedCurtainsAndArtworkFollowWalls")}</p>
      <fieldset disabled={disabled}>
        {layers.map((layer) => (
          <LayerDetails key={layer.id} layer={layer}>
            <label>
              <input
                type="checkbox"
                checked={layer.visible !== false}
                onChange={(event) =>
                  update(layer.id, { visible: event.target.checked })
                }
              />
              {t("openings.showThisGroup")}
            </label>
            <AttachmentField
              document={document}
              item={layer}
              onChange={(parent_furniture_id) =>
                update(layer.id, { parent_furniture_id, parent_wall_id: null })
              }
            />
            {layer.parent_wall_id && (
              <p>
                {t("openings.followsWall")}{" "}
                <button
                  type="button"
                  onClick={() => update(layer.id, { parent_wall_id: null })}
                >
                  {t("openings.unlinkFromWall")}
                </button>
              </p>
            )}
            <div className="edit-number-grid">
              <NumberField
                label={`${layer.name} X`}
                value={layer.x}
                onCommit={(x) => update(layer.id, { x })}
              />
              <NumberField
                label={`${layer.name} Y`}
                value={layer.y}
                onCommit={(y) => update(layer.id, { y })}
              />
              <NumberField
                label={t("openings.height", { name: layer.name })}
                value={layer.elevation}
                onCommit={(elevation) => update(layer.id, { elevation })}
              />
              <NumberField
                label={t("openings.angle", { name: layer.name })}
                unit="°"
                min={-360}
                max={360}
                value={layer.rotation || 0}
                onCommit={(rotation) => update(layer.id, { rotation })}
              />
            </div>
            <button
              type="button"
              onClick={() =>
                onChange({
                  ...document,
                  layout: {
                    ...document.layout,
                    presentation_layers: layers.filter(
                      (item) => item.id !== layer.id,
                    ),
                  },
                })
              }
            >
              {t("openings.deleteThisGroup")}
            </button>
          </LayerDetails>
        ))}
      </fieldset>
    </details>
  );
}

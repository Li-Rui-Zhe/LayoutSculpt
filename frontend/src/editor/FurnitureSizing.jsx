import { displayApiError, localError } from "../apiErrors.js";
import { limitText } from "../text.js";
import { useTranslation } from "react-i18next";
import { useState, useRef, useEffect } from "react";
import { api } from "../api.js";
import { dimensionStatus, furnitureSizeStatus } from "./dimensions.js";
import { furnitureNames } from "./geometry.js";
import { furnitureName } from "../library/furnitureName.js";

export default function FurnitureSizing({ item, document, onApply }) {
  const { t } = useTranslation();
  const [source, setSource] = useState(
    item.size_reference?.source || "product",
  );
  const defaultName = furnitureNames[item.kind] || t("furnishing.myFurniture");
  const [editedName, setEditedName] = useState(null);
  const name = editedName ?? furnitureName(item);
  const [size, setSize] = useState(
    [item.width, item.depth, item.height].map((n) =>
      String(Math.round(n * 1000) / 10),
    ),
  );
  const [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const [applied, setApplied] = useState(null);
  const lock = useRef(false);
  useEffect(() => {
    setSource(item.size_reference?.source || "product");
  }, [item.edit_id, item.size_reference?.source]);
  useEffect(() => {
    setEditedName(null);
    setSize(
      [item.width, item.depth, item.height].map((n) =>
        String(Math.round(n * 1000) / 10),
      ),
    );
  }, [item.edit_id, item.name, item.auto_name, item.width, item.depth, item.height]);
  const value = () => {
    const [width, depth, height] = size.map((n) =>
      n.trim() ? Number(n) / 100 : NaN,
    );
    if (
      ![width, depth, height].every(Number.isFinite) ||
      width < 0.1 ||
      width > 6 ||
      depth < 0.1 ||
      depth > 6 ||
      height < 0.02 ||
      height > 3
    )
      throw localError("furnishing.enterWidthAndDepthOf10");
    if (!name.trim() && item.name)
      throw localError("furnishing.enterAFurnitureName");
    return {
      ...item,
      ...(editedName !== null && { name: name.trim(), auto_name: false }),
      width,
      depth,
      height,
      size_reference: { source, width, depth, height },
    };
  };
  return (
    <details
      className="inspector-group furniture-sizing"
      onChange={() => {
        setMessage("");
        setApplied(null);
      }}
    >
      <summary>{t("furnishing.tryProductDimensions")}</summary>
      <p className="field-note">
        {t("furnishing.tryActualDimensionsUsingTheCurrent")}
      </p>
      <p className="field-note">
        {furnitureSizeStatus(item)}
        {t("furnishing.homeCalibrationPreservesFurnitureDimensions")}
      </p>
      {document && (
        <p className="field-note">
          {t("furnishing.home", {
            status: dimensionStatus(document.layout).label,
          })}
        </p>
      )}
      <label className="edit-label">
        {t("furnishing.furnitureDimensionSource")}
        <select
          aria-label={t("furnishing.furnitureDimensionSource")}
          value={source}
          onChange={(e) => setSource(e.target.value)}
        >
          <option value="product">
            {t("furnishing.productListingSpecifications")}
          </option>
          <option value="measured">{t("furnishing.measuredByMe")}</option>
        </select>
      </label>
      <label className="edit-label">
        {t("furnishing.furnitureName")}
        <input
          aria-label={t("furnishing.trialFurnitureName")}
          value={name}
          placeholder={defaultName}
          onChange={(e) => setEditedName(limitText(e.target.value, 60))}
        />
      </label>
      <div className="edit-number-grid">
        {[
          t("furnishing.width"),
          t("furnishing.depth"),
          t("furnishing.height"),
        ].map((label, i) => (
          <label className="edit-label" key={i}>
            {label} (cm)
            <input
              type="number"
              step="0.1"
              aria-label={t("furnishing.product", { dimension: label })}
              value={size[i]}
              onChange={(e) =>
                setSize((v) => v.map((n, j) => (j === i ? e.target.value : n)))
              }
            />
          </label>
        ))}
      </div>
      <button
        type="button"
        className="primary-button"
        disabled={busy}
        onClick={() => {
          try {
            const next = value();
            const result = onApply(next);
            if (result !== true)
              throw typeof result === "string"
                ? Error(result)
                : localError("furnishing.cannotApplyDimensionsNow");
            setMessage("");
            setApplied(next.size_reference);
          } catch (e) {
            setMessage(e);
          }
        }}
      >
        {t("furnishing.tryTheseDimensions")}
      </button>
      <button
        type="button"
        className="secondary-button"
        disabled={busy}
        onClick={async () => {
          if (lock.current) return;
          lock.current = true;
          setBusy(true);
          setMessage("");
          setApplied(null);
          try {
            const preset = value();
            preset.name ||= defaultName;
            await api("/furniture-presets", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(preset),
            });
            setMessage({ localKey: "furnishing.savedToMyFurnitureForReuse" });
          } catch (e) {
            setMessage(e);
          } finally {
            lock.current = false;
            setBusy(false);
          }
        }}
      >
        {busy ? t("surfaces.saving") : t("furnishing.saveToMyFurniture")}
      </button>
      {message && <p role="status">{displayApiError(message, t)}</p>}
      {applied &&
        item.size_reference?.source === applied.source &&
        ["width", "depth", "height"].every(
          (key) => item[key] === applied[key],
        ) && <p role="status">{t("furnishing.dimensionsAppliedDragToTryA")}</p>}
      <p className="field-note">
        {t("furnishing.beforeOrderingMeasureClearWidthDepth")}
      </p>
    </details>
  );
}

export function MyFurniture({ onPlace }) {
  const { t } = useTranslation();
  const [items, setItems] = useState([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);
  const read = async () => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      const result = await api("/furniture-presets", {
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setItems(result.items);
        setError("");
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(e);
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  };
  return (
    <details
      className="my-furniture"
      onToggle={(e) => {
        if (e.currentTarget.open) void read();
      }}
    >
      <summary>{t("furnishing.myFurnitureTryActualSizes")}</summary>
      <p>{t("furnishing.selectFurnitureAndSaveUnderTry")}</p>
      <button type="button" disabled={busy} onClick={read}>
        {busy ? t("surfaces.loading") : t("furnishing.refreshList")}
      </button>
      {!busy && !items.length && <p>{t("furnishing.noSavedFurnitureYet")}</p>}
      {items.map(({ id, item }) => (
        <div className="personal-furniture-item" key={id}>
          <strong>{furnitureName(item)}</strong>
          <small>
            {[item.width, item.depth, item.height]
              .map((n) => Math.round(n * 1000) / 10)
              .join(" × ")}{" "}
            cm
          </small>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              try {
                onPlace(item);
                setError("");
              } catch (e) {
                setError(e);
              }
            }}
          >
            {t("editor.choosePosition")}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await api(`/furniture-presets/${id}`, { method: "DELETE" });
                setItems((list) => list.filter((v) => v.id !== id));
              } catch (e) {
                setError(e);
              } finally {
                setBusy(false);
              }
            }}
          >
            {t("furnishing.removeRecord")}
          </button>
        </div>
      ))}
      {error && <p role="alert">{displayApiError(error, t)}</p>}
    </details>
  );
}

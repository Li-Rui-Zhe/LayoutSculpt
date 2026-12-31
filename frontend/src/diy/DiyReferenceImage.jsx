import { displayApiError } from "../apiErrors.js";
import { useTranslation } from "react-i18next";
import { useEffect, useRef, useState } from "react";
import { ImagePlus, X } from "lucide-react";
import { api } from "../api.js";

export default function DiyReferenceImage({
  value,
  onChange,
  disabled,
  onBusyChange,
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const controller = useRef(null),
    input = useRef(null);
  useEffect(
    () => () => {
      controller.current?.abort();
      controller.current = null;
      onBusyChange(false);
    },
    [],
  );
  const upload = async (file) => {
    if (!file || disabled || busy) return;
    setError("");
    if (!/\.(png|jpe?g|webp)$/i.test(file.name)) {
      setError({ localKey: "diy.chooseAPngJpgOrWebp" });
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError({ localKey: "diy.referenceImageMustBe10Mb" });
      return;
    }
    const current = new AbortController();
    controller.current = current;
    setBusy(true);
    onBusyChange(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const result = await api("/diy/references", {
        method: "POST",
        body,
        signal: current.signal,
      });
      if (controller.current === current) onChange(result.id);
    } catch (e) {
      if (!current.signal.aborted) setError(e);
    } finally {
      if (controller.current === current) {
        controller.current = null;
        setBusy(false);
        onBusyChange(false);
      }
    }
  };
  return (
    <section
      className="diy-reference"
      aria-label={t("diy.furnitureReferenceImage")}
    >
      <div className="diy-reference-heading">
        <strong>
          {t("diy.referenceImage")} <small>{t("diy.optional")}</small>
        </strong>
        <button
          type="button"
          className="secondary-button"
          disabled={disabled || busy}
          onClick={() => input.current?.click()}
        >
          <ImagePlus size={15} />
          {busy
            ? t("diy.uploading")
            : value
              ? t("diy.changeReference")
              : t("diy.uploadReference")}
        </button>
        <input
          ref={input}
          type="file"
          hidden
          aria-label={t("diy.uploadFurnitureReference")}
          accept="image/png,image/jpeg,image/webp"
          disabled={disabled || busy}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            void upload(file);
          }}
        />
      </div>
      {value && (
        <div className="diy-reference-preview">
          <a
            href={`/api/diy/references/${value}.png`}
            target="_blank"
            rel="noreferrer"
            aria-label={t("diy.viewOriginalReference")}
          >
            <img
              src={`/api/diy/references/${value}.png`}
              alt={t("diy.referenceForThisFurniture")}
            />
          </a>
          <div>
            <p>{t("diy.aiUsesTheShapeProportionsAnd")}</p>
            <button
              type="button"
              className="text-button"
              disabled={disabled || busy}
              onClick={() => {
                onChange(null);
                setError("");
              }}
            >
              <X size={14} />
              {t("diy.removeReference")}
            </button>
          </div>
        </div>
      )}
      <p className="field-note">{t("diy.uploadAnImageAloneOrAdd")}</p>
      {error && (
        <p role="alert" className="field-error">
          {displayApiError(error, t)}
          {t("diy.yourPreviousReferenceIsPreserved")}
        </p>
      )}
    </section>
  );
}

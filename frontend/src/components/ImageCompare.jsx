import { displayApiError } from "../apiErrors.js";
import { useTranslation } from "react-i18next";
import { useEffect, useState } from "react";
import { Columns2 } from "lucide-react";
import Modal from "./Modal.jsx";
import "./imageCompare.css";

function Picture({ source, label, onZoom, large }) {
  const { t } = useTranslation();
  const [blobUrl, setBlobUrl] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!(source instanceof Blob)) return;
    const url = URL.createObjectURL(source);
    setBlobUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [source]);
  const url = typeof source === "string" ? source : blobUrl;
  return (
    <figure>
      <figcaption>{label}</figcaption>
      {failed ? (
        <p role="status">{t("utility.unableToReadThisImage")}</p>
      ) : (
        url && (
          <button
            type="button"
            className={large ? "is-large" : ""}
            aria-label={
              large
                ? t("utility.backToSideBySide")
                : t("utility.enlarge", { name: label })
            }
            onClick={onZoom}
          >
            <img src={url} alt={label} onError={() => setFailed(true)} />
          </button>
        )
      )}
    </figure>
  );
}

export default function ImageCompare({
  sources,
  sourceLabel,
  result,
  resultLabel,
  title,
  disabled = false,
}) {
  const { t } = useTranslation();
  const [pair, setPair] = useState(null);
  const [index, setIndex] = useState(0);
  const [zoom, setZoom] = useState("");
  const [error, setError] = useState("");
  if (!sources?.length || !sources[0] || !result) return null;
  function open() {
    try {
      const image = typeof result === "function" ? result() : result;
      if (!image || image === "data:,") throw Error();
      setIndex(0);
      setZoom("");
      setError("");
      setPair({ sources, image });
    } catch {
      setError({ localKey: "utility.theResultIsStillLoadingTry" });
    }
  }
  return (
    <>
      <button
        type="button"
        className="secondary-button image-compare-trigger"
        disabled={disabled}
        onClick={open}
      >
        <Columns2 size={15} aria-hidden="true" />
        {title}
      </button>
      {error && <small role="status">{displayApiError(error, t)}</small>}
      {pair && (
        <Modal
          className="image-compare-dialog"
          title={title}
          onClose={() => setPair(null)}
        >
          {pair.sources.length > 1 && (
            <label>
              {t("utility.referenceView")}{" "}
              <select
                value={index}
                onChange={(e) => setIndex(Number(e.target.value))}
              >
                {pair.sources.map((_, i) => (
                  <option key={i} value={i}>
                    {t("utility.referenceNumber", { number: i + 1 })}
                  </option>
                ))}
              </select>
            </label>
          )}
          {zoom && (
            <button className="secondary-button" onClick={() => setZoom("")}>
              {t("utility.viewSideBySide")}
            </button>
          )}
          <div className="image-compare-pair" data-expanded={!!zoom}>
            {zoom !== "result" && (
              <Picture
                key={`source-${index}`}
                source={pair.sources[index]}
                label={sourceLabel}
                large={zoom === "source"}
                onZoom={() => setZoom(zoom ? "" : "source")}
              />
            )}
            {zoom !== "source" && (
              <Picture
                source={pair.image}
                label={resultLabel}
                large={zoom === "result"}
                onZoom={() => setZoom(zoom ? "" : "result")}
              />
            )}
          </div>
        </Modal>
      )}
    </>
  );
}

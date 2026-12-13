import { useEffect, useState } from "react";
import { Columns2 } from "lucide-react";
import Modal from "./Modal.jsx";
import "./imageCompare.css";

function Picture({ source, label, onZoom, large }) {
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
        <p role="status">这张图片暂时无法读取</p>
      ) : (
        url && (
          <button
            type="button"
            className={large ? "is-large" : ""}
            aria-label={large ? "返回并排对照" : `放大${label}`}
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
      setError("结果画面尚未就绪，请稍后再打开对照。");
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
      {error && <small role="status">{error}</small>}
      {pair && (
        <Modal
          className="image-compare-dialog"
          title={title}
          onClose={() => setPair(null)}
        >
          {pair.sources.length > 1 && (
            <label>
              参考视角{" "}
              <select
                value={index}
                onChange={(e) => setIndex(Number(e.target.value))}
              >
                {pair.sources.map((_, i) => (
                  <option key={i} value={i}>
                    第 {i + 1} 张
                  </option>
                ))}
              </select>
            </label>
          )}
          {zoom && (
            <button className="secondary-button" onClick={() => setZoom("")}>
              并排查看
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

import { useTranslation } from "react-i18next";
import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import Modal from "./Modal.jsx";

export default function CaptureDialog({ title, id, viewer, loading, onClose }) {
  const { t } = useTranslation();
  const [image, setImage] = useState(null);
  const [dimensions, setDimensions] = useState("");
  const [requested, setRequested] = useState(2048);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (image) return () => URL.revokeObjectURL(image.url);
  }, [image]);

  useEffect(() => {
    if (loading || !requested) return;
    let cancelled = false;
    let timer;
    async function capture() {
      try {
        const blob = await viewer.current?.snapshot({
          maxDimension: requested,
          asBlob: true,
        });
        if (!blob?.size) throw Error(t("utility.canvasExportFailed"));
        if (!cancelled) setImage({ url: URL.createObjectURL(blob), requested });
      } catch {
        if (!cancelled) setFailed(true);
      } finally {
        if (!cancelled) setRequested(null);
      }
    }
    // 先让浏览器绘制弹窗和进度，再提交高分辨率渲染。
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(capture, 0);
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [loading, requested, viewer]);

  return (
    <Modal
      title={t("utility.render", { title })}
      className="capture-dialog"
      onClose={onClose}
    >
      {image && (
        <img
          className="capture-image"
          src={image.url}
          alt={t("utility.value3DRenderOfTheCurrent")}
          onLoad={({ currentTarget }) =>
            setDimensions({
              width: currentTarget.naturalWidth,
              height: currentTarget.naturalHeight,
            })
          }
        />
      )}
      {requested ? (
        <p role="status" className="field-note">
          {loading
            ? t("utility.loadingSpace")
            : t("utility.generatingRender", {
                resolution: requested === 4096 ? " 4K" : "",
              })}
        </p>
      ) : (
        <>
          {image && dimensions && (
            <p className="field-note">{t("utility.pixels", dimensions)}</p>
          )}
          {failed && (
            <p role="alert" className="field-note">
              {t("utility.imageExportFailedTryAgain")}{" "}
              {image && t("utility.youCanStillSaveThePrevious")}
            </p>
          )}
          {image?.requested !== 4096 && (
            <button
              type="button"
              className="secondary-button"
              onClick={() => {
                setFailed(false);
                setRequested(image ? 4096 : 2048);
              }}
            >
              {image ? t("utility.create4KImage") : t("utility.regenerate")}
            </button>
          )}
          {image && (
            <a
              className="primary-button"
              href={image.url}
              download={t("utility.renderPng", {
                project: title,
                id: id.slice(0, 8),
              })}
            >
              <Download size={15} />
              {t("utility.saveRender")}
            </a>
          )}
        </>
      )}
    </Modal>
  );
}

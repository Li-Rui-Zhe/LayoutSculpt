import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import Modal from "./Modal.jsx";

export default function CaptureDialog({ title, id, viewer, loading, onClose }) {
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
        if (!blob?.size) throw Error("画布导出失败");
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
      title={`${title} · 效果图`}
      className="capture-dialog"
      onClose={onClose}
    >
      {image && (
        <img
          className="capture-image"
          src={image.url}
          alt="当前任务的三维效果图"
          onLoad={({ currentTarget }) =>
            setDimensions(
              `${currentTarget.naturalWidth} × ${currentTarget.naturalHeight} 像素`,
            )
          }
        />
      )}
      {requested ? (
        <p role="status" className="field-note">
          {loading
            ? "正在载入空间…"
            : `正在生成${requested === 4096 ? " 4K" : ""}效果图…`}
        </p>
      ) : (
        <>
          {image && <p className="field-note">{dimensions}</p>}
          {failed && (
            <p role="alert" className="field-note">
              图片导出未完成，请重试。{image && "仍可保存上一次生成的效果图。"}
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
              {image ? "生成 4K 图片" : "重新生成"}
            </button>
          )}
          {image && (
            <a
              className="primary-button"
              href={image.url}
              download={`${title}-${id.slice(0, 8)}-效果图.png`}
            >
              <Download size={15} />
              保存效果图
            </a>
          )}
        </>
      )}
    </Modal>
  );
}

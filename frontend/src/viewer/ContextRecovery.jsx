import { useTranslation } from "react-i18next";
import { useEffect, useRef, useState } from "react";
import "./contextRecovery.css";

// Three.js 负责重建 GPU 资源，设计数据及选中对象仍保留在原场景中。
export default function ContextRecovery({
  target,
  onRestored,
  onLost: notifyLost = null,
}) {
  const { t } = useTranslation();
  const [lost, setLost] = useState(false);
  const [message, setMessage] = useState("");
  const canvas = useRef(null),
    extension = useRef(null),
    callback = useRef(onRestored),
    lostCallback = useRef(notifyLost),
    timeout = useRef(null);
  callback.current = onRestored;
  lostCallback.current = notifyLost;
  useEffect(() => {
    let element,
      frame,
      attempts = 0;
    const onLost = (event) => {
      event.preventDefault();
      lostCallback.current?.();
      setLost(true);
      setMessage(t("tours.value3DDisplayInterruptedYourDesign"));
    };
    const restored = () => {
      clearTimeout(timeout.current);
      setLost(false);
      setMessage("");
      callback.current?.();
    };
    const bind = () => {
      element = target();
      if (!element) {
        if (++attempts < 60) frame = requestAnimationFrame(bind);
        return;
      }
      canvas.current = element;
      extension.current = element
        .getContext("webgl2")
        ?.getExtension("WEBGL_lose_context");
      element.addEventListener("webglcontextlost", onLost);
      element.addEventListener("webglcontextrestored", restored);
    };
    bind();
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timeout.current);
      element?.removeEventListener("webglcontextlost", onLost);
      element?.removeEventListener("webglcontextrestored", restored);
    };
  }, []);
  if (!lost) return null;
  const recover = () => {
    clearTimeout(timeout.current);
    try {
      extension.current?.restoreContext();
    } catch {
      /* 保留提示，可再次尝试。 */
    }
    setMessage(t("tours.restoring3DDisplayYourDesign"));
    timeout.current = setTimeout(
      () => setMessage(t("tours.cannotRestoreYetCloseOther3")),
      5000,
    );
  };
  return (
    <div className="context-recovery" role="alert">
      <p>{message}</p>
      <button className="secondary-button" onClick={recover}>
        {t("tours.restore3DPreview")}
      </button>
    </div>
  );
}

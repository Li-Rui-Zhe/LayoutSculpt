import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { useEffect, useState } from "react";
import {
  buildRefreshUrl,
  cleanBuildRefreshUrl,
} from "../hooks/buildRefresh.js";

export default function BuildNotice() {
  const { t } = useTranslation();
  const [version, setVersion] = useState("");
  const [dismissed, setDismissed] = useState("");
  useEffect(() => {
    const clean = cleanBuildRefreshUrl(location.href);
    if (clean !== location.href) history.replaceState(history.state, "", clean);
    const current = document
      .querySelector('script[type="module"][src*="/assets/index-"]')
      ?.getAttribute("src");
    if (!current) return; // 开发环境由 Vite 更新。
    let alive = true;
    let controller = null;
    let pending = false;
    const check = async () => {
      if (!alive || document.hidden) return;
      if (controller) {
        // 检查期间的多次切回只需补查一次。
        pending = true;
        return;
      }
      controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const response = await fetch("/", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) return;
        const page = new DOMParser().parseFromString(
          await response.text(),
          "text/html",
        );
        const latest = page
          .querySelector('script[type="module"][src*="/assets/index-"]')
          ?.getAttribute("src");
        if (alive) setVersion(latest && latest !== current ? latest : "");
      } catch {
        /* 连接异常由统一连接提示处理。 */
      } finally {
        clearTimeout(timer);
        controller = null;
        if (pending) {
          pending = false;
          void check();
        }
      }
    };
    void check();
    const timer = setInterval(check, 60000);
    window.addEventListener("focus", check);
    return () => {
      alive = false;
      controller?.abort();
      clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, []);
  if (!version || version === dismissed) return null;
  return (
    <aside
      className="connection-notice"
      role="status"
      aria-label={t("utility.workspaceUpdate")}
    >
      <div>
        <strong>{t("utility.updateAvailable")}</strong>
        <p>{t("utility.saveYourDesignBeforeRefreshingTo")}</p>
      </div>
      <button
        onClick={() =>
          location.replace(buildRefreshUrl(location.href, version))
        }
      >
        {t("utility.savedRefresh")}
      </button>
      <button
        aria-label={t("utility.updateLater")}
        onClick={() => setDismissed(version)}
      >
        <X size={16} aria-hidden="true" />
      </button>
    </aside>
  );
}

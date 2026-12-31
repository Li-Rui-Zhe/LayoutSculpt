import { useEffect, useRef, useState } from "react";
import { useUrlContext } from "../hooks/urlContext.js";

const mobileQuery = "(max-width: 1000px)";

export function useWorkspaceNavigation({
  id,
  job,
  active,
  host,
  tour,
  hasModel,
  reviewing,
}) {
  const defaultTab = hasModel ? "design" : "activity";
  const [requestedTab, setTab] = useUrlContext(
    "tab",
    () => {
      try {
        const saved = sessionStorage.getItem(`workspace-tab:${id}`);
        return hasModel &&
          ["design", "source", "activity", "assets", "edit"].includes(saved)
          ? saved
          : defaultTab;
      } catch {
        return defaultTab;
      }
    },
    active,
  );
  // 旧链接可能指向已结束的审核页，示例和本地模型也没有任务页签。
  const staleTab = !job || (requestedTab === "review" && !reviewing);
  const tab = staleTab ? defaultTab : requestedTab;
  useEffect(() => {
    if (active && tab !== requestedTab) setTab(tab);
  }, [active, tab, requestedTab, setTab]);
  useEffect(() => {
    try {
      sessionStorage.setItem(`workspace-tab:${id}`, tab);
    } catch {}
  }, [id, tab]);
  const [selectedPanel, setPanel] = useState(hasModel ? "rooms" : "task");
  // 房间和外观依赖三维视口，查看图纸、记录和成果时保留预览页的选择。
  const panel =
    tab !== "design" && ["rooms", "design"].includes(selectedPanel)
      ? "task"
      : selectedPanel;
  const [mobile, setMobile] = useState(() => matchMedia(mobileQuery).matches);
  const [inspectorOpen, setInspectorOpen] = useState(!mobile);
  // 漫游只临时隐藏面板，不改用户原来的展开状态或选中页签。
  const inspectorVisible = inspectorOpen && !tour;
  useEffect(() => {
    const media = matchMedia(mobileQuery);
    const change = () => {
      setMobile(media.matches);
      if (media.matches) setInspectorOpen(false);
    };
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  useEffect(() => {
    if (!inspectorOpen || !active || tour) return;
    const close = (event) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !document.querySelector("dialog[open]")
      ) {
        setInspectorOpen(false);
        host.current?.querySelector(".workspace-tools button")?.focus();
      }
    };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [inspectorOpen, active, tour]);
  const previousStatus = useRef(job?.status);
  useEffect(() => {
    if (job?.status !== previousStatus.current) {
      setTab((current) =>
        job?.status === "succeeded" && ["assets", "source"].includes(current)
          ? current
          : job?.status === "succeeded"
            ? "design"
            : job?.status === "awaiting_review"
              ? "review"
              : "activity",
      );
      setPanel(job?.status === "succeeded" ? "overview" : "task");
      setInspectorOpen(!mobile);
      previousStatus.current = job?.status;
    }
  }, [job?.status, mobile, setTab]);
  return {
    tab,
    setTab,
    panel,
    setPanel,
    mobile,
    inspectorOpen,
    setInspectorOpen,
    inspectorVisible,
  };
}

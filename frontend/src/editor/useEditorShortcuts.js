import { useEffect, useEffectEvent } from "react";

export function useEditorShortcuts(
  enabled,
  placementTools,
  applyHistory,
  onEscape,
) {
  const handleKey = useEffectEvent((event) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.target.isContentEditable ||
      ["INPUT", "TEXTAREA", "SELECT"].includes(event.target.tagName) ||
      document.querySelector("dialog[open], .factory-workspace[inert]")
    )
      return;
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && key === "z") {
      event.preventDefault();
      applyHistory(event.shiftKey);
      return;
    }
    const {
      placement,
      architecturePlacement,
      canRotate,
      rotatePlacement,
      cancelPlacement,
    } = placementTools;
    if (!placement && !architecturePlacement) {
      if (key === "escape") onEscape?.();
      return;
    }
    if (key === "escape") {
      event.preventDefault();
      cancelPlacement();
    } else if (key === "r" && !event.ctrlKey && !event.metaKey && canRotate) {
      event.preventDefault();
      rotatePlacement();
    }
  });

  useEffect(() => {
    if (!enabled) return;
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [enabled]);
}

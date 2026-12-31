import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../api.js";
import { displayApiError } from "../apiErrors.js";

export function useLibraryPlacement({
  active,
  assetId,
  targetId,
  onPlace,
  preferences,
}) {
  const { t } = useTranslation();
  const [scale, setScale] = useState("100");
  const [placing, setPlacing] = useState(false);
  const [placeError, setPlaceError] = useState("");
  const pending = useRef(null);

  useLayoutEffect(() => setScale("100"), [assetId]);
  useLayoutEffect(() => {
    setPlaceError("");
    setPlacing(false);
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [active, assetId, targetId]);

  async function place() {
    if (!active || pending.current || !assetId) return;
    const controller = new AbortController();
    pending.current = controller;
    setPlacing(true);
    setPlaceError("");
    try {
      const ratio = Number(scale) / 100;
      if (!Number.isFinite(ratio) || ratio < 0.1 || ratio > 2) {
        setPlaceError({ localKey: "library.invalidScale" });
        return;
      }
      const template = await api("/library/placement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: assetId }),
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      for (const key of ["width", "depth", "height"]) template[key] *= ratio;
      await onPlace(template, targetId);
      preferences.change("recent", assetId);
    } catch (e) {
      if (!controller.signal.aborted) setPlaceError(e);
    } finally {
      // 换选后旧请求可能比新请求更晚结束。
      if (pending.current === controller) {
        pending.current = null;
        setPlacing(false);
      }
    }
  }
  return { scale, setScale, place, placing, placeError: displayApiError(placeError, t) };
}

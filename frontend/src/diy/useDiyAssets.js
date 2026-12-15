import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api.js";

export function isGenerating(asset) {
  return asset?.status === "queued" || asset?.status === "running";
}

export function useDiyAssets(asset, setError) {
  const [items, setItems] = useState([]);
  const pending = useRef(null);
  const refresh = useCallback(async () => {
    // 保存、切换和后台轮询可能重叠，只有最新的列表请求能更新界面。
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    try {
      const result = await api("/diy/assets", { signal: controller.signal });
      if (!controller.signal.aborted) setItems(result.items);
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }, []);

  useEffect(() => {
    refresh().catch((error) => setError(error.message));
    return () => pending.current?.abort();
  }, [refresh, setError]);

  // 当前素材已有详情轮询，只有其他素材也在生成时才需要刷新列表。
  const backgroundJobs = items.some(
    (item) => item.id !== asset?.id && isGenerating(item),
  );
  useEffect(() => {
    if (!backgroundJobs) return;
    let alive = true;
    const poll = async () => {
      if (!pending.current) await refresh().catch(() => {});
      if (alive) timer = setTimeout(poll, 2500);
    };
    let timer = setTimeout(poll, 2500);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [backgroundJobs, refresh]);

  return { items, refresh };
}

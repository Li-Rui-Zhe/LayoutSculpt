import { localizedLabels } from "../i18n/index.js";
// 建模服务暂不返回实际百分比，null 交由组件展示阶段估算；只有场景就绪才确认 100%。
export function previewProgress(phase) {
  return phase === "ready" ? 100 : null;
}

export const previewStages = localizedLabels({
  pending: "live.preparingSync",
  building: "live.building3DModel",
  downloading: "structure.receiveModel",
  loading: "live.loadingMaterialsAndScene",
  ready: "live.value3DSynced",
});

import { Save } from "lucide-react";
import { api } from "../api.js";
import { json } from "./diyRequests.js";

export function DiyFooter({
  onClose,
  onUse,
  onLibrary,
  saveBeforeUse,
  closeAfterUse,
  useLabel,
  asset,
  baseline,
  busy,
  setPending,
  preserveSize,
  design,
  designRef,
  generating,
  unsaved,
  issues,
  refresh,
  clearAsset,
  inputValid,
  act,
  guard,
  save,
  persist,
}) {
  return (
    <footer className="diy-footer">
      <span>
        {generating
          ? "AI 生成中"
          : unsaved
            ? "有未保存的修改"
            : asset?.status === "ready"
              ? `${asset.request?.prompt ? "AI 结果已自动保存到素材库" : "已保存到素材库"} · 版本 ${asset.revision}`
              : "保存后可反复使用"}
      </span>
      {asset && (
        <button
          className="text-button"
          disabled={busy || generating}
          onClick={() =>
            setPending({
              label: "移出素材库",
              message:
                "确认移出此素材？已放入户型的副本不会受影响。当前未保存的修改将被舍弃。",
              run: () =>
                act(async () => {
                  await api(`/diy/assets/${asset.id}/archive`, json({}));
                  clearAsset();
                  await refresh();
                }),
            })
          }
        >
          移出素材库
        </button>
      )}
      {asset?.status === "ready" && (
        <a href={`/api/diy/assets/${asset.id}/model.glb`} download>
          下载已保存 GLB
        </a>
      )}
      <button
        className="secondary-button"
        disabled={busy || generating || !design || !!issues.length}
        onClick={() => save(true)}
      >
        另存为新素材
      </button>
      <button
        className={onUse ? "secondary-button" : "primary-button"}
        data-diy-save
        disabled={busy || generating || !design || !!issues.length}
        onClick={() => save()}
        title={
          busy
            ? "正在处理，请稍候"
            : generating
              ? "AI 生成完成后会自动保存"
              : !design
                ? "请先生成或创建素材"
                : issues[0] ||
                  (unsaved
                    ? "保存当前修改到素材库"
                    : "当前内容已保存；修改属性后可再次保存")
        }
      >
        <Save size={14} />
        {busy
          ? "正在处理…"
          : unsaved
            ? "保存修改"
            : asset?.status === "ready"
              ? "已保存"
              : "保存素材"}
      </button>
      {onUse && (
        <button
          className="primary-button"
          disabled={busy || generating || !design || !!issues.length}
          onClick={() => {
            if (inputValid())
              act(async () => {
                const current = structuredClone(designRef.current);
                if (
                  saveBeforeUse &&
                  (JSON.stringify(current) !== baseline ||
                    asset?.status !== "ready")
                ) {
                  await persist(current);
                }
                await onUse(current, { preserveSize });
                if (closeAfterUse) onClose();
              });
          }}
        >
          {busy
            ? "正在处理…"
            : saveBeforeUse && !unsaved && asset?.status === "ready"
              ? "选择家具放置位置"
              : useLabel}
        </button>
      )}
      {onLibrary && asset?.status === "ready" && (
        <button
          className="text-button"
          disabled={busy || generating}
          onClick={() =>
            guard(() => onLibrary(asset.id), "舍弃未保存修改并查看素材库")
          }
        >
          在素材库查看
        </button>
      )}
    </footer>
  );
}

import ImageCompare from "../components/ImageCompare.jsx";
import { Sparkles, Plus, Armchair, Box } from "lucide-react";
import DiyPreview from "./DiyPreview.jsx";
import { designIssues } from "./design.js";
import { sameDesign } from "./draftRecovery.js";

export function DiyWorkbench({
  workbench,
  snapshotRef,
  root,
  recoverable,
  draftOffline,
  compareBase,
  setCompareBase,
  asset,
  partId,
  setPartId,
  setError,
  busy,
  design,
  generating,
  draftSync,
  commit,
  resolveRecovery,
  focusPrompt,
  dimensions,
  startTemplate,
}) {
  return (
    <section ref={workbench} className="diy-workbench">
      <div className="diy-canvas-heading">
        <span>
          <Box size={16} />
          三维预览
        </span>
        <small>
          <i />
          {design ? "实时编辑" : "你的创作空间"}
        </small>
      </div>
      {recoverable && (
        <details className="diy-draft-choice">
          <summary>有另一份未保存草稿 · 查看选择</summary>
          <p>当前内容与草稿不同。选择后继续自动保存，未选择前保留原草稿。</p>
          <button
            disabled={busy || generating}
            onClick={() => resolveRecovery(true)}
          >
            恢复草稿继续编辑
          </button>
          <button
            disabled={busy || generating || !design}
            onClick={() => resolveRecovery(false)}
          >
            保留当前内容
          </button>
          {recoverable.remoteDocument &&
            !sameDesign(recoverable.document, recoverable.remoteDocument) &&
            !sameDesign(design, recoverable.remoteDocument) && (
              <button
                disabled={busy || generating}
                onClick={() => resolveRecovery(true, true)}
              >
                恢复服务端草稿
              </button>
            )}
        </details>
      )}
      {draftOffline && (
        <p role="status">连接暂时中断，可继续编辑；恢复后自动同步。</p>
      )}
      {draftSync.error && <p role="alert">{draftSync.error}</p>}
      {asset?.request?.base && (
        <button
          aria-pressed={compareBase}
          onClick={() => setCompareBase(!compareBase)}
        >
          {compareBase ? "返回 AI 修改后" : "查看 AI 修改前"}
        </button>
      )}
      {design && !compareBase && asset?.request?.reference_id && (
        <ImageCompare
          title="参考图与家具对照"
          sources={[`/api/diy/references/${asset.request.reference_id}.png`]}
          sourceLabel="生成时的家具参考图"
          result={() => snapshotRef.current?.()}
          resultLabel="当前家具"
        />
      )}
      <DiyPreview
        snapshotRef={snapshotRef}
        emptyContent={
          <div className="diy-canvas-welcome">
            <div className="diy-welcome-symbol">
              <Armchair size={42} strokeWidth={1.3} />
              <Sparkles size={16} />
            </div>
            <h2>想做一件什么家具？</h2>
            <p>描述外形、尺寸和材质，或从模板开始调整。</p>
            <div className="diy-start-options">
              <button
                className="primary-button"
                disabled={busy || generating}
                onClick={focusPrompt}
              >
                <Sparkles size={15} /> 描述家具
              </button>
              <button
                className="secondary-button"
                disabled={busy || generating}
                onClick={() => startTemplate("cabinet")}
              >
                试试玄关柜模板 <Plus size={14} />
              </button>
            </div>
          </div>
        }
        assetKey={asset?.id || "draft"}
        design={compareBase ? asset.request.base : design}
        selected={compareBase ? null : partId}
        onTransform={
          compareBase || busy || generating
            ? undefined
            : (id, change) => {
                const next = structuredClone(design),
                  p = next.parts.find((p) => p.id === id);
                if (!p || p.edit_locked) return false;
                Object.assign(p, change);
                const errors = designIssues(next);
                if (errors.length) {
                  setError(errors[0]);
                  return false;
                }
                commit(next);
                return true;
              }
        }
        onSelect={(id) => {
          if (
            !root.current?.querySelector(
              'input:invalid, input[aria-invalid="true"]',
            )
          )
            setPartId(id);
          else setError("请先修正当前部件的数值，再选择其他部件。");
        }}
      />
      <div className="diy-status">
        <span>
          {dimensions
            ? `${design.parts.length} 个部件 · ${dimensions.map((n) => n.toFixed(2)).join(" × ")} m`
            : "等待生成或选择素材"}
        </span>
        <span>圆角、面板、圆柱与软包部件</span>
      </div>
    </section>
  );
}

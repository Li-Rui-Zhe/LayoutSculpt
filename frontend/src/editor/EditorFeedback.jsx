import { useMemo } from "react";
import { roomRepairs } from "./roomRepair.js";
import { problems } from "./geometry.js";
import { deriveOutline, sameArchitecture } from "./autoOutline.js";
import "./editorRecovery.css";
import { DimensionStatus } from "./DimensionCalibration.jsx";
import { Check, AlertTriangle } from "lucide-react";
import {
  applyOpeningHeightFix,
  preparePreviewDocument,
} from "./previewDocument.js";

function RoomConflict({
  issue,
  issues,
  draft,
  disabled,
  locate,
  commitParameter,
}) {
  const doc = draft.document;
  const choices = useMemo(
    () => roomRepairs(doc, issue, issues),
    [doc, issue, issues],
  );
  const names = doc.layout.rooms;
  return (
    <div className="room-conflict">
      <div>
        <strong>
          {names[issue.index].name}与{names[issue.otherIndex].name}重叠
        </strong>
        <small>
          {choices.length
            ? `重叠约 ${Number(choices[0].area.toFixed(3)) || "<0.001"} ㎡。选择归属后会自动裁剪另一侧边界，可撤销。`
            : "无法安全裁剪。可回退修改，或定位房间调整边界、检查锁定状态。"}
        </small>
      </div>
      {choices.map(({ next, name, cut }, index) => (
        <button
          key={index}
          type="button"
          disabled={disabled}
          title={`裁剪${cut}，保留${name}边界`}
          onClick={() => commitParameter(next)}
        >
          修复并保留给{name}
        </button>
      ))}
      {[issue.index, issue.otherIndex].map((index) => (
        <button
          key={index}
          type="button"
          className="room-locate"
          onClick={() => locate("rooms", index)}
        >
          定位{names[index].name} ↗
        </button>
      ))}
    </div>
  );
}

export function EditorFeedback({
  applyHistory,
  resetDesign,
  editing,
  job,
  draft,
  busy,
  error,
  setError,
  validationOpen,
  setValidationOpen,
  document,
  issues,
  placementWarnings,
  serverCheck,
  hasFeedback,
  detailError,
  feedbackSuggestions,
  adviceCount,
  locate,
  commitParameter,
}) {
  const rollback = useMemo(() => {
    if (!issues.length) return 0;
    const past = draft.past || [];
    for (let i = past.length - 1; i >= 0; i--) {
      const doc = past[i];
      if (
        !problems(doc).length &&
        (sameArchitecture(doc.layout, draft.base.layout) ||
          !deriveOutline(doc.layout).issue)
      )
        return past.length - i;
    }
    return 0;
  }, [issues, draft.past, draft.base]);
  return (
    <div className="edit-feedback">
      {draft.constraintError && <p role="alert">{draft.constraintError}</p>}
      <DimensionStatus layout={document.layout} />
      <div
        className={`edit-check-summary ${hasFeedback ? "has-problems" : "is-clear"}`}
        role="status"
      >
        {hasFeedback ? <AlertTriangle size={15} /> : <Check size={15} />}
        <p
          title={validationOpen ? undefined : error || draft.storageError || ""}
        >
          {validationOpen && hasFeedback
            ? issues.length
              ? `${issues.length} 处布局问题，请修复后保存`
              : error || draft.storageError || "布局检查详情 · 建议不影响保存"
            : error ||
              draft.storageError ||
              (issues.length
                ? `${issues.length} 处布局问题，请调整后保存`
                : adviceCount
                  ? `${adviceCount} 项布局建议，可继续保存`
                  : serverCheck.status === "checking"
                    ? "基础检查通过 · 正在检查碰撞与通行"
                    : serverCheck.status === "done"
                      ? serverCheck.issues.length
                        ? `${serverCheck.issues.length} 项设计建议`
                        : "几何与通行检查通过"
                      : "基础检查通过")}
        </p>
        {issues.length > 0 && (rollback || draft.dirty) ? (
          <button
            type="button"
            className="draft-rollback"
            disabled={busy || editing || draft.restoreConflict}
            title={
              rollback
                ? `撤销最近 ${rollback} 步，可重做`
                : "撤回全部草稿修改，可撤销"
            }
            onClick={() =>
              rollback ? applyHistory(false, rollback) : resetDesign()
            }
          >
            {rollback ? "回退到上次正常布局" : "还原原方案"}
          </button>
        ) : null}
        <button
          type="button"
          aria-label={validationOpen ? "收起布局问题" : "查看布局问题"}
          aria-expanded={validationOpen && hasFeedback}
          aria-controls={`edit-feedback-${job.id}`}
          disabled={!hasFeedback}
          onClick={() => setValidationOpen((value) => !value)}
        >
          {validationOpen && hasFeedback ? "收起详情" : "查看详情"}
        </button>
      </div>
      {hasFeedback && validationOpen && (
        <div
          className="edit-issues"
          role="region"
          aria-label="布局检查详情"
          id={`edit-feedback-${job.id}`}
        >
          <div>
            {detailError && <p>{detailError}</p>}
            {draft.storageError && (
              <div>
                <p>{draft.storageError}</p>
                {draft.restoreConflict && (
                  <div>
                    <button onClick={() => draft.resolveRestore(true)}>
                      保留本地修改并同步
                    </button>
                    <button onClick={() => draft.resolveRestore(false)}>
                      使用服务端草稿
                    </button>
                    <small>选择前会备份两份草稿，避免丢失修改。</small>
                  </div>
                )}
                <button
                  onClick={() => {
                    const blob = new Blob(
                      [JSON.stringify(draft.document, null, 2)],
                      { type: "application/json" },
                    );
                    const url = URL.createObjectURL(blob);
                    const a = globalThis.document.createElement("a");
                    a.href = url;
                    a.download = "人工设计草稿备份.json";
                    a.click();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                  }}
                >
                  备份当前草稿
                </button>
                <button onClick={draft.reload}>读取后端最新草稿</button>
              </div>
            )}
            {issues.slice(0, 5).map((issue, index) =>
              issue.code === "room_overlap" ? (
                <RoomConflict
                  key={index}
                  issue={issue}
                  issues={issues}
                  draft={draft}
                  disabled={busy || editing || draft.restoreConflict}
                  locate={locate}
                  commitParameter={commitParameter}
                />
              ) : (
                <button
                  key={index}
                  onClick={() => locate(issue.type, issue.index)}
                >
                  {issue.text} <span>定位 ↗</span>
                </button>
              ),
            )}
            {preparePreviewDocument(document).adjustments.map((change) => (
              <div
                className="opening-height-fix"
                key={`height-${change.index}`}
              >
                <small>
                  {change.label} 的预览已按墙高显示，原始尺寸未修改。
                </small>
                <button
                  type="button"
                  disabled={busy || change.locked}
                  title={
                    change.locked
                      ? "该对象已锁定，请先解锁"
                      : "修正尺寸，可撤销"
                  }
                  onClick={() => {
                    try {
                      commitParameter(
                        applyOpeningHeightFix(draft.document, change.index),
                      );
                    } catch (e) {
                      setError(e.message);
                    }
                  }}
                >
                  按墙高修正{change.label}
                </button>
              </div>
            ))}
            {issues.length > 5 && (
              <p>另有 {issues.length - 5} 处问题，调整后会继续提示。</p>
            )}
            {adviceCount > 0 && (
              <p>以下为布局建议，不影响保存和生成三维，可按需要继续调整。</p>
            )}
            {placementWarnings.slice(0, 5).map((issue, index) => (
              <button
                key={`advice-${index}`}
                onClick={() => locate(issue.type, issue.index)}
              >
                建议：{issue.text} <span>定位 ↗</span>
              </button>
            ))}
            {placementWarnings.length > 5 && (
              <p>另有 {placementWarnings.length - 5} 项淋浴布局建议。</p>
            )}
            {feedbackSuggestions.slice(0, 8).map((issue, index) =>
              issue.type && Number.isInteger(issue.index) ? (
                <button
                  key={`server-${index}`}
                  onClick={() => locate(issue.type, issue.index)}
                >
                  建议：{issue.text} <span>定位 ↗</span>
                </button>
              ) : (
                <p key={`server-${index}`}>建议：{issue.text}</p>
              ),
            )}
            {feedbackSuggestions.length > 8 && (
              <p>
                另有 {feedbackSuggestions.length - 8} 项建议，调整后继续检查。
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

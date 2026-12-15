import RoomIcon from "./RoomIcon.jsx";
import TaskProgress from "./TaskProgress.jsx";
import EnvironmentPicker from "./EnvironmentPicker.jsx";
import {
  Box,
  Plus,
  Check,
  ArrowUpRight,
  RotateCcw,
  Square,
  SlidersHorizontal,
  Upload,
  ArrowRight,
  PencilRuler,
} from "lucide-react";
import { MaterialDock } from "./Materials.jsx";
import { initialStudio } from "../hooks/useStudio.js";
import { effortLabel } from "../hooks/useModels.js";
import { showcase } from "../catalog.js";
import { terminal } from "../api.js";
import { StatusBadge } from "./TaskRail.jsx";
import { Pipeline } from "./TaskActivity.jsx";

export function RoomPanel({
  id,
  rooms,
  roomView,
  roomIsolated,
  setRoomIsolated,
  loading,
  setNotice,
  viewer,
  selectRoom,
}) {
  return (
    <section className="model-room-panel" aria-label="三维房间">
      <div className="room-panel-heading">
        <h2>房间</h2>
        {rooms.length > 0 && <span>{rooms.length} 个</span>}
      </div>
      {rooms.length > 0 ? (
        <>
          <div className="room-views" role="radiogroup" aria-label="定位房间">
            {[{ id: "", name: "全屋视角" }, ...rooms].map((room) => (
              <label key={room.id} className="room-view-option">
                <RoomIcon name={room.name} />
                <span>{room.name}</span>
                <input
                  type="radio"
                  name={`room-view-${id}`}
                  value={room.id}
                  checked={roomView === room.id}
                  onChange={() => selectRoom(room.id)}
                />
              </label>
            ))}
          </div>
          <button
            hidden={!roomView}
            disabled={loading}
            aria-pressed={roomIsolated}
            onClick={() => {
              if (viewer.current?.isolateRoom(roomIsolated ? null : roomView))
                setRoomIsolated(!roomIsolated);
              else
                setNotice(
                  "此模型没有可用的房间边界，请保存为新的三维版本后重试。",
                );
            }}
          >
            {roomIsolated ? "退出房间隔离" : "只看此房间"}
          </button>
        </>
      ) : (
        <p>{loading ? "正在读取房间…" : "当前模型暂无房间可定位。"}</p>
      )}
    </section>
  );
}

export function OverviewPanel({
  job,
  projects,
  onCreate,
  imported,
  hasModel,
  setTab,
  setPanel,
  setInspectorOpen,
  mobile,
  busy,
  setBusy,
  setActionError,
  setImproving,
}) {
  const sample = !job && !imported;
  const currentResult = job?.result;
  return (
    <div className="overview-panel">
      <div className="overview-heading">
        <span className="eyebrow">空间方案</span>
        <h2>{job || imported ? "你的空间方案" : "你的家，可以这样开始。"}</h2>
        <p>
          {imported
            ? imported.name
            : job
              ? "从原始户型，查看完整空间。"
              : "先逛逛这个家，再创造你的。"}
        </p>
      </div>
      {job?.source_url ? (
        <button
          className="source-preview"
          aria-label="查看原始户型图"
          onClick={() => {
            setTab("source");
            if (mobile) setInspectorOpen(false);
          }}
        >
          <img src={job.source_url} alt="当前方案的原始户型图" />
          <span>
            原图对照 <ArrowUpRight size={14} />
          </span>
        </button>
      ) : (
        sample && (
          <div className="sample-overview">
            <span className="sample-eyebrow">原创样板间 / 光庭系列</span>
            <h3>{showcase.title.split(" · ")[0]}</h3>
            <p>把自然光留给生活，把温柔留给夜晚。</p>
            <div
              className="sample-palette"
              aria-label="奶油白、胡桃木、鼠尾草绿配色"
            >
              <i style={{ background: "#e9e1ce" }} />
              <i style={{ background: "#79583e" }} />
              <i style={{ background: "#87947a" }} />
              <span>自然 · 温润 · 松弛</span>
            </div>
            <div className="sample-features">
              <span>洞石岛台</span>
              <span>胡桃木客厅</span>
              <span>静谧书房</span>
              <span>花园露台</span>
            </div>
          </div>
        )
      )}
      <div className="overview-actions">
        {!job && (
          <button className="primary-button full-width" onClick={onCreate}>
            <Plus size={16} />
            生成我的户型
          </button>
        )}
        {sample && (
          <button
            className="secondary-button full-width"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const value = await projects.copySample();
                projects.select(value);
              } catch (e) {
                setActionError(e.message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "正在准备独立副本…" : "复制示例，开始我的设计"}
          </button>
        )}
        <button
          className="secondary-button full-width"
          onClick={() => {
            setTab("design");
            setPanel("design");
          }}
          disabled={!hasModel}
        >
          <SlidersHorizontal size={16} />
          调整外观
        </button>
        {job?.status === "succeeded" && (
          <button
            className="text-button full-width"
            disabled={busy}
            onClick={() => setImproving(true)}
          >
            改进方案 <ArrowRight size={14} />
          </button>
        )}
      </div>
      <SpaceStats job={job} imported={imported} overview />
      {sample && (
        <p className="overview-count-note">
          客厅、餐厅、厨房为连通的开放区域，分别计为功能分区；另含主卧、书房、浴室和露台。
        </p>
      )}
      {currentResult && (
        <div className="overview-verification">
          <h3>结构核对</h3>
          <p>
            <span
              className={`review-dot ${currentResult.consistency?.source_reviewed ? "verified" : "pending"}`}
            />
            {currentResult.consistency?.source_kind === "authored_sample"
              ? "原创设计示例 · 非图片识别结果"
              : currentResult.consistency?.source_reviewed
                ? "原图结构已人工核对"
                : "原图结构未经人工核对"}
          </p>
          <p>
            <span
              className={`review-dot ${currentResult.consistency?.geometry_verified ? "verified" : "pending"}`}
            />
            {currentResult.consistency?.geometry_verified
              ? "三维几何校验通过"
              : "三维几何尚未校验"}
          </p>
          {!!currentResult.quality?.issues?.length && (
            <button className="text-button" onClick={() => setPanel("task")}>
              {currentResult.quality.issues.length} 处问题待查看{" "}
              <ArrowRight size={13} />
            </button>
          )}
        </div>
      )}
      <p className="overview-footnote">
        {job
          ? "当前任务与成果保存在本机"
          : imported
            ? "正在预览本地 GLB 文件"
            : "示例空间可自由探索"}
      </p>
    </div>
  );
}

export function AppearancePanel({
  job,
  imported,
  onImportModel,
  id,
  rooms,
  setFloorRequest,
  hasModel,
  setTab,
  thumbs,
  settings,
  reset,
  selectMaterial,
  studio,
}) {
  const { state, update } = studio;
  const currentResult = job?.result;
  return (
    <>
      {hasModel && (
        <div className="inspector-section inspector-materials">
          <div className="section-heading">
            <h2>墙面与地板</h2>
          </div>
          <MaterialDock
            state={state}
            onSelect={selectMaterial}
            onCategory={(category) => update({ category })}
            rooms={rooms}
            onRoom={(floorTarget) => update({ floorTarget })}
            onSaveFloors={
              job?.status === "succeeded"
                ? () => {
                    setFloorRequest({
                      id: crypto.randomUUID(),
                      state: structuredClone(state),
                    });
                    setTab("edit");
                  }
                : null
            }
          />
        </div>
      )}
      <div className="inspector-section">
        <div className="section-heading">
          <h2>空间概览</h2>
          <Box size={14} />
        </div>
        <SpaceStats job={job} imported={imported} />
      </div>
      {!hasModel ? (
        <div className="inspector-section muted">
          生成完成后，可调整当前任务的材质、光照和显示效果。
        </div>
      ) : (
        <>
          {currentResult?.quality && (
            <div className="inspector-section">
              <div className="section-heading">
                <h2>设计检查</h2>
                <Check size={14} />
              </div>
              <p className="verification-state">
                {currentResult.consistency?.source_kind === "authored_sample"
                  ? "原创设计示例 · 非图片识别结果"
                  : currentResult.consistency?.source_reviewed
                    ? "原图结构已人工核对"
                    : "原图结构尚未人工核对"}{" "}
                ·{" "}
                {currentResult.consistency?.geometry_verified
                  ? "模型截面校验通过"
                  : "模型尚未执行截面校验"}
              </p>
              <p className="field-note">
                {currentResult.quality.furniture_count} 件家具 ·{" "}
                {currentResult.quality.decorative_light_count != null
                  ? `${currentResult.quality.editable_light_count} 盏独立灯具 · ${currentResult.quality.decorative_light_count} 处装饰光源`
                  : `${currentResult.quality.light_count} 盏灯`}
              </p>
              <p className="field-note">
                {currentResult.quality.issues.length
                  ? `有 ${currentResult.quality.issues.length} 处结构或摆放问题，详见任务说明。`
                  : "未检测到明显的家具穿墙、重叠或堵门。"}
              </p>
            </div>
          )}
          <div className="inspector-section">
            <div className="section-heading">
              <h2>环境与照明</h2>
            </div>
            <EnvironmentPicker
              inline
              value={state.preset}
              thumbnails={thumbs}
              onChange={(preset) => update({ preset })}
            />
            {state.preset === "night" && (
              <p className="field-note">
                {id === "sample"
                  ? "切换夜晚，查看空间的暖光照明效果。"
                  : "夜晚由方案中的灯具照明。进入人工设计可调整灯位、亮度和色温。旧任务可更新三维效果以补充照明。"}
              </p>
            )}
            <div className="slider-heading">
              <label htmlFor="daylight">环境光强度</label>
              <b>{state.daylight}%</b>
            </div>
            <input
              id="daylight"
              type="range"
              min="0"
              max="100"
              value={state.daylight}
              onChange={(e) => update({ daylight: Number(e.target.value) })}
            />
          </div>
          <div className="inspector-section">
            <div className="section-heading">
              <h2>显示设置</h2>
              <SlidersHorizontal size={14} />
            </div>
            {[
              ["shadows", "模型阴影"],
              ["rotate", "自动旋转"],
              ["grid", "地面参考线"],
            ].map(([key, label]) => (
              <label className="toggle-row" key={key}>
                {label}
                <input
                  type="checkbox"
                  role="switch"
                  checked={settings[key]}
                  onChange={(e) =>
                    update({
                      settings: {
                        ...settings,
                        [key]: e.target.checked,
                      },
                    })
                  }
                />
              </label>
            ))}
            <button
              className="text-button reset-appearance"
              onClick={() => {
                update(structuredClone(initialStudio));
                reset();
              }}
            >
              <RotateCcw size={12} />
              重置本任务外观
            </button>
          </div>
          {!job && (
            <div className="inspector-section">
              <button
                className="secondary-button full-width"
                onClick={onImportModel}
              >
                <Upload size={14} />
                导入本地 GLB
              </button>
              <p className="field-note">
                可预览已有模型，导入文件仅保留在当前页面。
              </p>
            </div>
          )}
        </>
      )}
    </>
  );
}

function SpaceStats({ job, imported, overview = false }) {
  const sample = !job && !imported;
  const stats = sample ? showcase : job?.result;
  return (
    <div className={overview ? "overview-stats" : "space-stats"}>
      <div>
        <strong>
          {stats?.area ?? "—"}
          <small>㎡</small>
        </strong>
        <span>{overview ? "户型面积" : "建筑轮廓面积"}</span>
      </div>
      <div>
        <strong>{stats?.room_count ?? "—"}</strong>
        <span>{sample ? "功能分区" : overview ? "空间数量" : "识别空间"}</span>
      </div>
    </div>
  );
}
export function TaskPanel({
  job,
  projects,
  onCreate,
  parentId,
  hasModel,
  tab,
  setActionError,
  initialModel,
}) {
  return (
    <>
      {job ? (
        <>
          {tab !== "activity" && (
            <div className="inspector-section">
              <div className="section-heading">
                <h2>任务状态</h2>
                <StatusBadge status={job.status} />
              </div>
              {!(
                tab === "design" &&
                !hasModel &&
                !initialModel &&
                !terminal(job.status)
              ) && <TaskProgress job={job} />}
              <Pipeline job={job} />
            </div>
          )}
          <div className="inspector-section">
            <div className="section-heading">
              <h2>生成参数</h2>
              <span>独立快照</span>
            </div>
            <dl className="task-parameters">
              <dt>生成模型</dt>
              <dd>{job.result?.model || job.options.model || "本地默认"}</dd>
              <dt>推理强度</dt>
              <dd>
                {effortLabel(
                  job.result?.reasoning_effort || job.options.reasoning_effort,
                )}
              </dd>
              <dt>空间风格</dt>
              <dd>
                {
                  {
                    natural: "自然原木",
                    cream: "奶油简约",
                    modern: "现代雅致",
                    custom: "自定义风格",
                  }[job.options.style]
                }
                {job.options.style === "custom" && (
                  <p className="field-note">{job.options.style_description}</p>
                )}
              </dd>
              <dt>AI 结构复核</dt>
              <dd>{job.options.collaboration ? "已启用" : "未启用"}</dd>
              <dt>家具方案</dt>
              <dd>
                {{
                  basic:
                    job.options.creation_mode === "roam"
                      ? "白模模板"
                      : "基础几何",
                  library: "家具库",
                }[job.result?.furniture?.mode || job.options.furniture_mode] ||
                  "历史任务未记录"}
              </dd>
            </dl>
            {job.options.notes && (
              <div className="task-notes">
                <b>设计要求</b>
                <p>{job.options.notes}</p>
              </div>
            )}
            {parentId && (
              <button
                className="text-button"
                onClick={async () => {
                  const parent = projects.jobs.find((j) => j.id === parentId);
                  if (parent) projects.select(parent);
                  else
                    setActionError(
                      "来源任务暂未加载，请在任务栏中搜索其编号。",
                    );
                }}
              >
                来源任务 #{parentId.slice(0, 6)} <ArrowUpRight size={12} />
              </button>
            )}
          </div>
          {job.result && (
            <div className="inspector-section">
              <h2>识别说明</h2>
              <p className="field-note">{job.result.scale_note}</p>
              {job.result.warnings?.length > 0 && (
                <details>
                  <summary>查看 {job.result.warnings.length} 条说明</summary>
                  <ul>
                    {job.result.warnings.map((text, i) => (
                      <li key={i}>{text}</li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}
        </>
      ) : (
        <div className="inspector-section">
          <h2>开始你的第一个设计</h2>
          <p className="field-note">
            上传自己的户型图，即可建立独立的生成任务。
          </p>
          <button className="primary-button full-width" onClick={onCreate}>
            <Plus size={14} />
            新建生成任务
          </button>
        </div>
      )}
    </>
  );
}

export function TaskRecovery({
  job,
  onConnections,
  busy,
  actionError,
  setRetrying,
  action,
}) {
  return (
    <div className="inspector-footer">
      {job.can_review_recognition && (
        <button
          className="primary-button full-width"
          disabled={busy}
          onClick={() => action("reviewRecognition")}
        >
          查看已识别的平面图
        </button>
      )}
      {job.can_recover_structure && (
        <>
          <p className="field-note">
            可从已保存的平面结构继续，沿用本次审核设置。
          </p>
          <button
            className="secondary-button full-width"
            disabled={busy}
            onClick={() => action("retry", { reuse_structure: true })}
          >
            <PencilRuler size={14} />
            {job.options.review_mode === "preview"
              ? "用已识别结构继续生成"
              : "继续核对已识别结构"}
          </button>
        </>
      )}
      {actionError && (
        <p className="field-error" role="alert">
          {actionError}
        </p>
      )}
      {job.result?.failure?.code === "input_image_rejected" ? (
        <p className="field-note">
          原图已保留。请在左侧更换图片后继续，当前图片不会继续建模。
        </p>
      ) : !terminal(job.status) ? (
        <button
          className="secondary-button full-width"
          disabled={busy}
          onClick={() => action("cancel")}
        >
          <Square size={13} />
          取消本次生成
        </button>
      ) : (
        <>
          {["authentication", "quota_exceeded"].includes(
            job.result?.failure?.code,
          ) && (
            <button
              className="secondary-button full-width"
              onClick={onConnections}
            >
              检查 AI 接入
            </button>
          )}
          <button
            className="primary-button full-width"
            disabled={busy}
            onClick={() => action("continue", { revision: job.updated_at })}
          >
            <RotateCcw size={14} />
            {busy ? "正在继续…" : "继续生成"}
          </button>
          <p className="field-note">
            沿用原设置，复用有效步骤；已有设计版本保留。
          </p>
          <button
            className="text-button full-width"
            disabled={busy}
            onClick={() => setRetrying(true)}
          >
            更换模型重新生成
          </button>
        </>
      )}
      <small>当前任务与其他生成相互独立</small>
    </div>
  );
}

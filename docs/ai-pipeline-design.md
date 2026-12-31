[项目首页](../README.zh-CN.md) / [文档中心](README.md) · [English](ai-pipeline-design.en.md)

# 户型图到三维的流程设计

<sub>LayoutSculpt / 开发与维护</sub>

<details>
<summary>本页导航</summary>

- [职责分工](#职责分工)
- [代码入口](#代码入口)
- [结构识别](#结构识别)
- [增量复核](#增量复核)
- [确认与一致性](#确认与一致性)
- [渐进展示](#渐进展示)
- [家具与交付](#家具与交付)
- [时间预算与恢复](#时间预算与恢复)
- [阶段缓存](#阶段缓存)
- [指标与验证](#指标与验证)

</details>

适用场景：本地单人，浏览器连接本机服务。AI 来源在接入页选择本机 Codex 或 DeepSeek API；户型识别需要具备图片能力的模型，不能把文字模型当作视觉模型。两条接入方式共用结构约束、复核、家具规划、模型构建和恢复逻辑。生成 GLB 无需 Blender。

## 职责分工

网页通过 `Accept-Language` 传递界面语言。创建任务和重新规划时，服务端将 `output_language` 写入任务选项，和英文 Skill 一起指定 AI 输出语言。用户要求、图纸标注和自定义名称保留原文。继续生成沿用任务原有语言。切换界面语言会更新内置家具的默认名称、阶段与已编码的提示，已生成的自由文本保留原文。

AI 负责理解图片和提出家具布局；程序负责数据约束、几何构建与实际模型校验。AI 在转三维前对照原图处理分歧，用户可选择在此时核对一次平面图。

```mermaid
flowchart TD
    A[原图与参数] --> B[原图指纹]
    B --> Q{识别入口}
    Q -->|旧服务或快速 API| C[结构识别或精确匹配缓存]
    Q -->|新建页自动识别| S[独立定位原图轮廓和墙线]
    S --> T[整图和局部细读 / 统一像素坐标]
    T --> U[程序换算尺寸并检查几何]
    S --> V{独立复核 / 与细读并行}
    V -->|开启| W[独立读原图后比较 / 不接收候选]
    V -->|API 关闭| X[原图证据对照]
    W --> X
    U --> X
    X -->|明显分歧| A1[AI 对照原图定稿并记录估算]
    A1 --> R
    X -->|无阻塞提示| R
    C --> D[无损展开与几何校验]
    D --> E{可选 AI 复核}
    E -->|启用| F[对照原图提出增量修改]
    F --> G[原子应用补丁并校验]
    E -->|关闭| R{生成方式}
    G --> R
    R -->|默认| P[并行开始]
    P --> P1[只读建筑初稿 / 尚未人工核对]
    R -->|先人工核对| H[人工核对]
    F -->|超时或无效修改| G1[保留合格结构并记录复核状态]
    G1 --> R
    H -->|明确确认| I[锁定原图与结构]
    I --> J[家具规划及局部摆放检查]
    P --> J
    J --> K[本地 GLB 构建]
    K --> L[读取实际 GLB 校验]
    L --> M[完整预览 / 人工设计 / 下载]
```

## 代码入口

户型生成跨越多次请求，可能在看图、用户核对或构建模型时中断。主流程使用 LangGraph 管理七个节点，SQLite 保存检查点。下图中的节点名与代码和检查点一致。

```mermaid
flowchart LR
    recognize[recognize 识别] -->|开启复核| review[review 复核]
    recognize -->|有分歧| auto[automatic_review 自动定稿]
    recognize -->|直接通过| ready[prepare_review 生成前检查]
    review -->|有分歧| auto
    review -->|通过| ready
    auto --> ready
    ready -->|默认| preview[preview 初稿与家具并行]
    ready -->|用户勾选并确认| furnish[furnish 家具规划]
    replan[重新规划家具] --> furnish
    preview --> build[build 建模与校验]
    furnish --> build
    edit[保存人工编辑] --> build
```

家具 DIY、材质生成、单件家具建议和局部结构复核通过 `asyncio` 直接执行。户型、家具 DIY、材质各有独立的并发限制，三者共用任务注册、去重、取消和关闭逻辑。服务重启后，户型任务可以从检查点恢复，家具 DIY 和材质仅自动启动仍在排队的请求。单件建议与局部复核随请求断开而取消，用户应用建议后才更新草稿。

所有结构化设计请求共用 `generate_structured`。接入层选择模型并处理连接和响应状态，Pydantic 校验完整的单个 JSON 对象，业务模块再检查门窗位置、家具约束或材质参数。截断的 JSON 进入对应阶段的错误处理，可修正的阶段最多再请求一次。结构化解析错误只反馈字段位置和错误类型。LangGraph 仍间接依赖 `langchain-core`，安装时以锁文件为准。

| 要排查的问题 | 入口 |
| --- | --- |
| 服务启动、恢复和关闭 | [main.py](../backend/app/main.py) |
| 运行状态、模型选择与家具资源检查 | [api/runtime.py](../backend/app/api/runtime.py) |
| AI 连接配置、素材管理与数据维护 | [api/ai.py](../backend/app/api/ai.py)、[api/assets.py](../backend/app/api/assets.py) 和 [api/maintenance.py](../backend/app/api/maintenance.py) |
| 上传、确认、取消、继续、进度与成果 | [api/jobs.py](../backend/app/api/jobs.py) |
| 历史分页、增量同步与版本来源 | [api/history.py](../backend/app/api/history.py) 和 [source_provenance.py](../backend/app/source_provenance.py) |
| 创建重试、重建和人工编辑版本 | [api/revisions.py](../backend/app/api/revisions.py) |
| 主流程分支和人工核对时机 | [workflow.py](../backend/app/workflow.py) |
| 任务去重、关闭、断点恢复和文件校验 | [tasks.py](../backend/app/workflows/tasks.py) 和 [runner.py](../backend/app/workflows/runner.py) |
| 并行生成初稿、建模和最终交付检查 | [delivery.py](../backend/app/workflows/delivery.py) |
| 模型接入与结构化响应校验 | [ai_providers.py](../backend/app/ai_providers.py) 和 [structured_ai.py](../backend/app/structured_ai.py) |
| 户型阶段的缓存、修正与重试 | [agent_runner.py](../backend/app/workflows/agent_runner.py) |
| LayoutLens 本地分割与设备选择 | [floorplan_evidence.py](../backend/app/floorplan_evidence.py) 和 [LayoutLens 固定版本](../backend/vendor/layoutlens/README.md) |
| 共享家具约束与材质定义 | [spatial/constraints.py](../backend/app/spatial/constraints.py) 和 [spatial/surface_catalog.py](../backend/app/spatial/surface_catalog.py) |
| 快速与精细识别、原图证据 | [recognition_nodes.py](../backend/app/workflows/recognition_nodes.py) |
| 局部结构修复、墙段校验、独立复核与自动定稿 | [structure_repair.py](../backend/app/workflows/structure_repair.py) 和 [structure_review.py](../backend/app/workflows/structure_review.py) |
| 家具候选、缺项补放、局部继续与交付状态 | [furnishing_node.py](../backend/app/workflows/furnishing_node.py) |
| 过道连通、开门与家具让位 | [walking_routes.py](../backend/app/walking_routes.py) 和 [usability.py](../backend/app/usability.py) |
| 工作台导航与任务更新 | [WorkspaceNavigation.jsx](../frontend/src/components/WorkspaceNavigation.jsx) 和 [useJobActivity.js](../frontend/src/hooks/useJobActivity.js) |
| 编辑保存、人工确认与返回漫游 | [useEditorSave.js](../frontend/src/editor/useEditorSave.js) 和 [useRoamLayout.js](../frontend/src/hooks/useRoamLayout.js) |
| 平面与三维放置、移动旋转和快捷键 | [useEditorPlacement.js](../frontend/src/editor/useEditorPlacement.js)、[useEditorTransforms.js](../frontend/src/editor/useEditorTransforms.js) 和 [useEditorShortcuts.js](../frontend/src/editor/useEditorShortcuts.js) |
| 漫游历史、房间匹配与跨版本核对 | [useRoamHistory.js](../frontend/src/components/useRoamHistory.js)、[roamRooms.js](../frontend/src/components/roamRooms.js) 和 [useRoamInheritance.js](../frontend/src/components/useRoamInheritance.js) |

## 结构识别

采用紧凑数据传输，减少重复字段；坐标用 `[x,y]`，内部仍展开为标准 Layout。保留坐标精度、厚度、高度、开口范围、门扇方向、空间材质和证据灯位，不简化轮廓或强制轴对齐。

使用 Pydantic 和几何检查约束输出。无效多边形、开口越界及失效引用需要修正；疑似重复墙、入口遗漏等启发式判断作为核对提醒，不自动改写原图结构。

无尺寸标注时保存估算依据。AI 自报置信度仅供参考，不能作为图片理解正确性的证明。

## 增量复核

本节描述快速模式。新建页自动使用 `source_evidence → (recognition_pixels ∥ source_audit) → compare`：先定位原图像素证据并检查图片门禁，再同时细读结构和独立读图复核。细读结合整图与局部图输出像素结构，由程序统一换算为米；独立复核不接收初次候选，结束后才比较两份结果。正常流程的请求数量和质量检查不变。独立读取最多两项并行，取消会回收子任务；复核失败不会丢弃结构结果，也不会当作复核通过。成功复核结果随图状态持久化，恢复时核对原图摘要后复用。若结构细读失败，此次并行复核仍可能已经发生一次请求。出现明显分歧时，AI 对照原图定稿，仍有疑问的部分随结果说明。完整字段和提示阈值见 [精细识别与原图对照](source-evidence-recognition.md)。

独立角色对照原图检查轮廓、比例、房间、墙体、开口和通行。只输出有依据的增删改补丁，带原结构版本及对象 ID。

补丁在副本中一次性应用并完整校验；未知 ID、错误版本或无效结果不会产生部分修改。未提及的对象保留。复核超时、临时不可用或修正后仍无效时，保留有效候选并在结果中标记复核未完成。

## 确认与一致性

默认流程在复核结构或规划家具时提供建筑初稿预览，人工确认是独立状态。初稿与最终模型均可为 `source_reviewed=false`。只有明确点击确认，才保存原图摘要、结构摘要、确认时间及 `method=user_review`。家具规划不能改写墙体、门窗、房间和外轮廓。

结构摘要统一等价数字写法，例如 `90` 与 `90.0`，不四舍五入真实坐标。复用人工确认时，原图和结构都必须匹配当前摘要。

建模前后检查来源与确认结构；导出后重新读取实际 GLB，检查实体闭合、墙体体积、门窗高度区间截面、房间地面和建筑基座。浮点容差用于容纳 GLB 精度误差，不允许真实结构漂移。

墙体导出时先把各高度的平面轮廓对齐到 1 微米网格，消除相接墙边因坐标换算产生的细缝。完整墙体与剖切预览均按 GLB 的单精度坐标合并重合顶点，移除因此退化成线或点的三角面。导出校验仍以原始精度的平面结构为基准，逐层核对墙体和开口。

这些检查验证模型与结构数据一致；结构是否正确表达原图，仍需核对图纸。

## 渐进展示

`prepare_review` 完成来源和结构校验后按 `review_mode` 分流。新建任务默认 `preview`，直接生成三维。选择 `manual` 才在平面转三维前暂停一次，确认后直接进入家具规划和建模。历史任务沿用保存的审核选择。

自动生成模式下，已有可建模结构时，建筑初稿可以和局部复核或定稿并行。此时初稿带有 `under_review=true` 标记。开始家具规划时，结构摘要相同就复用初稿，结构改变则根据新版重新构建。预览链接携带结构版本，已被替换的版本返回 409。初稿使用正式 GLB 建模器生成墙体、地板和门窗，在 `initial-pending/` 完成构建并核验原图后发布到 `initial/`。若家具规划先完成，系统结束尚在构建的初稿，直接制作正式模型。初稿建模失败也可继续，交付前仍会检查原图和最终 GLB。

生成中的初稿可以查看和旋转，但不能直接人工编辑或作为正式成果下载；正式成果完成后开放人工设计。这样避免后台完成时覆盖用户修改。自定义风格的最终搭配在家具规划后补齐。多一次本地建筑构建改善等待体验，不保证完整方案更早完成。

## 家具与交付

真实漫游的家具规划读取 [通用白模目录](../assets/white-model/furniture.json)，按用途提供模板、尺寸与安装高度。自主 3D 模型选择素材库模式时，规划器在同一次请求中读取用户原话和[全部可用款式](furniture-selection-and-replacement.md#ai-如何选择)。中英文共用同一份候选目录，允许跨房间选款。继续生成时沿用原任务的家具模式。

家具的 `kind` 表示类型，`white_template` 表示外形，`use_id` 区分共用外形的用途。例如，`bedSingle` 可配合 `bed_kids` 表示儿童床。素材库模式直接从所选素材确定用途。改显示名不会改变选款、尺寸校验或漫游提示。新增特殊用途时，在模板的 `uses` 中登记素材编号和用途说明，按需用 `room_defaults` 指定各类房间的默认款。

有设计备注或自定义风格时，规划模型在同一次请求中返回家具和 `design_intent`。模型按 `room_id` 记录用户指定的用途（`intended_use`）和明确排除的家具类型（`excluded_furniture`）。例如“主卧改书房”让主卧按书房检查桌椅、安排照明，次卧仍按卧室检查床。已确认的房间和墙体保留原始数据。“床不要靠门”属于位置要求，仍需检查床。

`layout.json` 的 `room_uses` 按房间编号保存设计用途，GLB 在房间节点中分别记录 `room_type` 和 `intended_use`。漫游推荐与家具预览优先采用设计用途。独立淋浴间使用 `shower_room`，桑拿房使用 `sauna`，两者均可独立于完整卫生间布置。

局部补放、交付检查和继续布置共用质量报告中的设计要求。程序按当前布局和结构化要求重新计算缺项，用 `room_id` 和 `need_code` 定位，房间名仅用于显示。完整重新规划会根据原始输入重新判断。

素材预览、漫游取景和 GLB 导出共用[白模几何](../shared/white-model/geometry.js)与[模板映射](../shared/white-model/templates.js)。导出时，[Python 网格转换模块](../backend/app/spatial/white_meshes.py)按模板和尺寸去重，再通过 [Node.js 脚本](../scripts/white_furniture_meshes.mjs)批量生成顶点和法线。某一规格生成失败时，仅该规格改用基础造型。若本机缺少 Node.js 或整批超时，整批使用基础造型。可在任务的 `furniture-report.json` 中查看 `fallback` 列表。

默认布置若缺床或洗手盆，程序会先沿可用墙边试放。独立餐厅或书房有桌无座时，按桌面方向试放配套座椅，检查椅背后约 50 厘米的拉椅空间、开门和通行。用户填写了具体要求，或本地试放后仍有缺项时，由规划模型针对缺项补充。若这一步只补回桌子，默认方案可在本地配椅。

编辑器和后端共用[空间约束](../shared/space-rules.json)，长度以米计，面积以平方米计。餐椅可以浅入餐桌或书桌。台面设备需避开水槽、灶台、圆桌外角和转角桌缺口。

自动方案先检查房间归属、占地、实体墙碰撞与家具重叠，暂缓无法放置的单件并记录原因。随后按家具组检查开门、取物、上下床和连续通道。小幅平移仍有冲突且用户未提具体要求或仅指定风格时，程序会试转桌椅、将椅子适度收进桌下，或让卧室的独立床和柜沿附近实墙重新摆放。这个阶段保留家具尺寸，要求消除原有冲突且通过全屋复查。手动方案只检查。

前后端共用[任务状态](../shared/job-statuses.json)与[阶段编号](../shared/job-stages.json)。任务接口与进度事件提供 `status` 和 `stage_code`，界面按语言显示阶段。失败时，`result.failure.code` 标识原因，`retryable` 表示是否适合自动重试。下表中前两项是交付结果 `delivery_status`，后两项是任务状态 `status`。

| 状态 | 含义 |
| --- | --- |
| `ready` | 家具规划阶段完成并交付模型；局部调整见质量报告 |
| `structure_ready` | 房屋结构已交付，家具规划未完成，可直接继续布置家具 |
| `awaiting_review` | 等待用户确认，不生成最终模型 |
| `failed` | 本次未完成交付，保留原图、可用初稿与有效中间步骤 |

结构损坏、真实来源变化、确认结构不匹配或实际模型几何不一致仍阻止交付。仅结构交付不能计作完整家具方案成功。

“继续布置家具”基于已保存方案创建独立版本，不覆盖原版本和人工草稿。若希望以手动修改作为新规划基础，应先保存该设计版本。

## 时间预算与恢复

单阶段预算默认 1800 秒，包含启动、排队、一次校验修正和结果返回。可选复核另有默认 300 秒上限，不超过阶段预算。设为 0 表示该阶段不限时。

临时 AI 连接错误最多重连一次，使用原模型并计入阶段预算；不支持的模型和授权错误不盲目重复。文件处理与进程清理可能产生额外开销，这些配置不是远端响应保证。

LangGraph 保存图状态，SQLite 保存任务及事件。服务重启时将运行中或排队的任务重新排队，验证任务 ID、原图、参数与确认记录后从待执行节点继续。任务列表允许修改分类 `creation_mode`，恢复时使用检查点中的原始生成选项，保留用户选择的列表分类。处于 `awaiting_review` 的任务继续等待用户。失败或已取消的任务可手动继续或重试。

失败或取消后，默认操作是同任务“继续生成”，不重新选模型。SQLite 事务比较用户看到的任务更新时间，只重开该次终态；重复点击不会启动两个 worker，旧请求不能再次重开下一轮失败。恢复前等待上一轮 worker 退出，前端重新订阅进度，不被历史失败事件提前关闭。

识别失败后可供核对的候选保存在 `recognition-candidate.json`，包含原图摘要、候选结构和尝试记录。恢复时核对原图摘要并校验候选结构。诊断日志仅用于排查问题。

没有检查点时从原输入重跑，仍可利用有效阶段缓存；检查点与输入不一致时拒绝盲目复用。更换模型重新生成仍是独立新版本，不把不同参数混进旧检查点。登录失效或额度不足提供 AI 接入入口，不自动换服务商。

| 接口 | 用途 |
| --- | --- |
| `POST /api/jobs`，`review_mode=preview\|manual` | 创建任务并选择默认预览或先人工核对 |
| `POST /api/jobs/{id}/continue`，JSON `revision` | 沿用原参数继续失败/取消的任务，revision 为任务的 updated_at |
| `POST /api/jobs/{id}/retry` | 以原图和所选参数创建独立重试版本 |
| `GET /api/jobs/{id}/timeline?recent=true` | 按时间正序返回最近 100 条进度，省略每条事件中的生成结果 |
| `GET /api/jobs/{id}/events?compact=true&after=…` | 按批推送 `items`，追上最新事件后在 `job` 中附上当前任务。重连优先采用 `Last-Event-ID` |
| `GET /api/jobs/{id}/preview/model.glb` | 读取已发布的生成初稿，仅供查看 |

进度面板由 [useJobActivity.js](../frontend/src/hooks/useJobActivity.js) 管理。事件与终态在同一个数据库快照中读取。新写入的纯进度事件引用同一任务最近一次完整结果，原有历史记录继续可读。省略上述查询选项时，历史接口按游标正序分页，实时接口逐条发送事件，两者都还原当时的完整结果。

人工设计的 `POST /api/jobs/{id}/preview` 为另一条热更新接口，不与生成初稿混用。

## 阶段缓存

缓存键包含原图 SHA-256、任务输入、项目技能、输出 schema、流程版本、模型、强度和本地环境指纹。环境指纹包含服务商、账号指纹及 CLI 版本信息，不保存登录凭据。

缓存键包含实际发送的指令和 `output_language`，避免跨语言复用 AI 文案。仅缓存完整且通过校验的结果。读取时验证内容摘要并执行当前规则，损坏缓存按未命中处理。缓存不继承人工确认；主动重新规划或复核绕过相应缓存。

## 指标与验证

每个任务保存 `pipeline-metrics.json`，记录阶段、模型、强度、尝试次数、连接重试、缓存命中、输入／输出字符数及耗时。字符数不是 token 数，不用于推算固定速度提升。

成功率按不同原图、策略版本和交付类型统计。已保存方案回放验证确定性建模，不能代替新图识别测试。实际命令及验收范围见 [测试说明](testing.md)。

---

[← 文档中心](README.md) · [返回项目首页](../README.zh-CN.md)

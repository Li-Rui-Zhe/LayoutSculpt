[项目首页](../README.md) / [文档中心](README.md)

# 测试与验收

<sub>LayoutSculpt / 开发与维护</sub>

<details>
<summary>本页导航</summary>

- [基础检查](#基础检查)
- [项目数据版本](#项目数据版本)
- [专项浏览器检查](#专项浏览器检查)
- [真实 AI 与耗时](#真实-ai-与耗时)
- [成功率](#成功率)
- [当前限制](#当前限制)
- [自动检查与性能记录](#自动检查与性能记录)
- [建筑构件与文档更新验证（2026-10-28）](#建筑构件与文档更新验证2026-10-28)
- [历史验证记录（2026-10-26）](#历史验证记录2026-10-26)

</details>

所有命令从项目根目录运行。测试与生成质量分别评估，自动化通过不代表 AI 能正确识别任意原图。

## 基础检查

```powershell
pnpm test:backend
pnpm test:frontend
pnpm build
pnpm test:prelaunch
```

| 检查 | 范围 |
| --- | --- |
| 后端 | 数据契约、结构确认、阶段缓存、AI 临时错误、检查点恢复、取消、真实 GLB 和一致性 |
| 前端 | 编辑几何、开口安装、平面导航、模型选择、场景生命周期、灯光、剖切及取景 |
| 构建 | 生成用于本机发布的前端页面 |
| 浏览器预上线 | 默认三维初稿、同任务继续、人工核对、刷新恢复、真实建模、灯光、草稿导出、移动端及受限存储 |

测试数量会随版本变化，以本次测试输出和 CI 结果为准。历史验收记录不代表当前版本已通过检查。

`test:prelaunch` 启动独立测试服务，使用固定 AI 响应和真实建模器，Windows 默认使用本机 Edge，Mac 使用 Playwright Chromium（先执行 `pnpm exec playwright install chromium`）。服务自动选择空闲端口，在 `data/prelaunch-tests/<UUID>` 下运行。成功退出后自动清理本次临时数据库和模型，验收报告和截图保存在 `data/visual-review/`。验收失败或指定 `node scripts/prelaunch.mjs --keep-data` 时保留本次目录，便于复查。

在项目根目录执行 `python -m scripts.clean_prelaunch` 预览超过 7 天的旧验收目录。用 `--days 14` 调整保留天数，追加 `--apply` 才会删除。清理范围限定在上述 UUID 目录，跳过正在使用、近期更新或包含符号链接的目录。

## 项目数据版本

[数据格式定义](../backend/app/data_schema.py)中的 `SCHEMA_VERSION` 单独管理持久化格式。当前值为整数 `1`。发布版本变化时，仅当读写格式发生不兼容变化才递增这个值。

- 本地工作区在 `data-version.json` 中记录 `schema_version`，主数据库使用 SQLite 的 `PRAGMA user_version`。启动前先核对版本。旧数据目录请用原版本打开，也可以把 `STUDIO_DATA_DIR` 指向独立的新目录。不要手动改写版本号。
- 预览、户型复核、重建和成果包中的项目文档均包含 `schema_version`。导入 ZIP 时按根目录的 `layout.json` 校验版本。缺少版本、类型不符或版本不匹配时拒绝导入，返回 `409 projectIncompatible`。
- 备份清单同时记录打包格式、数据格式和应用数据发布版本。恢复前先核对清单、文件完整性和数据库版本。旧备份请使用创建备份的版本恢复。
- 浏览器编辑草稿的本地格式由 [draftCache.js](../frontend/src/editor/draftCache.js) 独立管理。仅断网或请求超时可尝试从本地基线恢复。服务端拒绝打开的项目不能用浏览器副本绕过检查。

修改格式后运行 `python -m pytest backend/tests/test_data_schema.py backend/tests/test_data_maintenance.py` 和 `node --test frontend/tests/draft-cache.test.js`，再验证中英文界面均能显示导入失败原因。

## 专项浏览器检查

| 运行命令 | 检查内容 |
| --- | --- |
| `node scripts/prelaunch.mjs --roam` | 创建草稿跨模式恢复、漫游历史按方案隔离、白模与写实切换、风格与窗景匹配。用固定历史记录验证切回标签页和重新联网后的队列同步、跨方案停止权限与效果图入口恢复。 |
| `node scripts/prelaunch.mjs --panorama` | 验证单房间与整屋全景提交时使用的白模底图和家具区域图、切换风格、暂停恢复及手机端停止生成。拦截生图和停止请求。 |
| `node scripts/prelaunch.mjs --placement` | 在隔离户型中验证墙体、门窗和灯具的平面与三维放置、取消、撤销重做和 GLB 预览。 |
| `node scripts/prelaunch.mjs --diy` | 模板编辑、撤销重做、版本保存、移出和恢复、锁定部件后切换模板、真实 GLB 下载和导入。用固定响应检查旧任务晚到、后台刷新、取消和重试入口。 |
| `node scripts/prelaunch.mjs --gaussian` | 从历史记录打开扶手椅示例、跨标签页同步、删除确认、摆放高度校验及厘米换算、GLB 入库与放置、SPLAT 导出、损坏文件恢复。用合成环拍图检查贴边提示、优化前后尺寸独立和当前作品编辑保留。 |
| `node scripts/prelaunch.mjs --progressive` | 验证真实建筑初稿切换到完整家具模型、失败后继续同一任务、复核换版时保留用户正在查看的生成记录。验收服务等待浏览器读到初稿再释放模拟家具响应。 |

上述专项可以单独运行。常规 `pnpm test:prelaunch` 包含渐进生成、悬停对比度、主流程和异常恢复。验收服务使用固定 AI 响应，并关闭该服务的 AI 缓存，避免相同样本过早命中结果。

高斯专项默认用固定策略验证环拍优化。若已[安装单图模型](../README.zh-CN.md#gaussian)，把环境变量 `REVIEW_GAUSSIAN_PHOTO` 设为本地家具照片路径，再运行 `pnpm test:prelaunch --gaussian`。这会额外在本机 CPU 上执行单图生成，检查进度、取消后立即重试、原图对照、刷新恢复和原始网格入库。照片需完整展示主体，大小在 20 MB 以内。

精细识别专项运行 `node scripts/prelaunch.mjs --source-evidence`，覆盖独立读图分歧、统一坐标叠加、透明度与房间名称、移动端和刷新恢复、人工确认和自动交付后的真实 GLB、成品原图叠加的切换，以及旧服务的能力提示。坐标、图像证据和传输顺序专项见 `backend/tests/test_source_evidence.py` 与 `frontend/tests/source-alignment.test.js`。固定响应测试和单张真实图对照均不能代替多样本准确率评估。

浏览器检查脚本位于 `scripts/review/`。

部分旧专项脚本需要已有任务及运行中的本机服务，开发页默认读取 `STUDIO_FRONTEND_PORT`（默认 5173），部分脚本直连 8000 或 8011，请先核对脚本参数及 `REVIEW_URL` 支持情况；不要为运行测试结束其他项目的进程。

```powershell
node scripts/review/verify_showcase.mjs
node scripts/review/verify_workspace.mjs <成功任务ID>
node scripts/review/verify_editor_openings.mjs <任务ID>
node scripts/review/verify_editor_navigation.mjs <任务ID>
node scripts/review/verify_delivery_notice.mjs <成功任务ID>
```

编辑器检查使用隔离浏览器上下文，其中固定响应及模拟交互不能代替真实 AI 验收。运行前应了解各脚本所需的任务状态。

`pnpm test:visual <model-url> [output-dir]` 直接加载开发模块拍摄白天、夜晚、俯视和完整墙体，需要 `pnpm dev`。默认使用项目的开发端口，也可以用 `REVIEW_URL` 指定开发服务地址。

截图、报告、数据库及模型输出全部保存在被忽略的 `data/`，不加入公开仓库。

工作台连接专项运行 `node scripts/review/verify_workbench_connection.mjs`：覆盖加载与离线状态、DeepSeek/Codex 来源更新、单个任务或项目信息接口失败、慢请求超时、重新检测、网络恢复与页面聚焦。全部 API 使用隔离响应，检查表单内容保留、无 Codex 运行时请求和无真实写入。`backend/tests/test_ai_connections.py` 同时验证选择 DeepSeek 后，健康检查、设置读取与运行时检查不会启动或读取本机 Codex 模型。

识别卡点专项运行 `node scripts/prelaunch.mjs --recognition-checkpoint`：使用隔离数据、确定性 AI 响应和真实 GLB 建模，检查显眼的平面图开关、连续两次失败后的原因与候选展示、手机布局、刷新恢复、平面编辑入口、主动重试保留原版本，以及用户接受后的实际建模。`backend/tests/test_recognition_checkpoint.py` 另覆盖小幅修正、凹角墙体平移、不可建模结果不绕过校验、旧任务恢复不调用 AI 与确认版本冲突。

建筑构件专项运行 `node scripts/review/verify_architecture_library.mjs`：覆盖五类 17 个样板、分类与搜索、墙段适配、门窗新增与替换、撤销、重叠拦截、旧后端提示、手机布局及墙面立体材质预览。脚本模拟任务和草稿接口，使用正式 GLB 建模器生成并校验隔离模型，不修改真实任务。`backend/tests/test_opening_variants.py` 另校验门窗样式导出、实际截面及前后端部件几何的一致性。

三维实时编辑专项见 `scripts/review/verify_live_doors.mjs` 与 `verify_generated_drag.mjs`：检查已有模型变换、取消、撤销、刷新恢复，以及不必要的预览请求和加载提示。运行前阅读脚本的任务 ID 与服务配置，隔离草稿，不将测试修改写入用户设计。单元测试覆盖灯具部件完整性、门扇枢轴、浮点尾差和绘制合帧。

公开 GIF 录制与编码方法见 [仓库内容](repository.md)。它只演示实际页面操作，隔离用户数据与凭据，不作为 AI 生成质量的验收结果。真实 GLB 流程测试为独立 Python 冷启动预留等待时间，断言仍检查实际模型及交付状态；耗时应另用基准记录，不能把超时上限当作性能承诺。

## 真实 AI 与耗时

```powershell
.\.venv\Scripts\python.exe -X utf8 scripts/benchmark_ai.py --source <原图路径> --model <图片模型> --effort medium
.\.venv\Scripts\python.exe -X utf8 scripts/benchmark_delivery.py --run data/ai-benchmarks/<验证目录ID>
```

这些命令会调用本机已登录的 AI，使用隔离数据目录。前者停在结构核对；后者使用明确标记的性能测试候选进行家具和建模验证，不代表用户已经核对原图。

比较首次调用和缓存复用时，保持原图、模型、强度、提示、运行环境一致，并分别记录识别、复核、家具和建模耗时。远端排队与网络会影响结果，不能用单次观测推出固定加速比例。

## 成功率

```powershell
.\.venv\Scripts\python.exe -X utf8 scripts/report_generation_success.py
.\.venv\Scripts\python.exe -X utf8 scripts/report_generation_success.py --replay
```

报告按不同原图、策略版本和交付状态分类。完整家具方案、仅房屋结构、失败、取消及待确认分别记录；首次成功与重试成功不能混为同一指标。

`--replay` 只重建已保存的方案并检查实际 GLB，不调用 AI，不能作为新原图识别成功率样本。原图到结构的准确性需要对照图纸评估；结构到模型的一致性由几何校验评估。

### 墙体导出回归（2026-11-24）

在 18 张 CubiCasa5K 和 4 张 Wikimedia Commons 户型中，旧版交付了 8 份，另 14 份在建筑初稿导出时失败。固定原有识别结果复测，8 份已完成的布局均成功重建，14 个失败任务从建模前的检查点继续，全部自动生成了带家具的成品。

另外从未参加上述完整流程的 CubiCasa5K 样本中，按图片文件大小取 1/6、1/2、5/6 分位，分别为 `9655`、`10316`、`9464`。关闭阶段缓存，从原图开始精细识别，3 张均自动交付，耗时分别为 168、245、281 秒。

逐份读取 GLB 核对地板、墙体和不同高度的开口。另对先前选定的 5 处无门通道在距地 0.6 米和 1.5 米处切片，通行线段均未被墙、门或窗构件阻断。本机交替测量两版墙体生成耗时，每张各跑两次，22 张的中位数由 0.245 秒变为 0.273 秒。

合成回归用例可用 `python -m pytest backend/tests/test_consistency.py -q` 复跑，覆盖斜墙与窗交接、几乎贴合的平行墙、真实的 1 厘米间隙，以及堵门和整体错位的反例。

## 当前限制

缺少尺寸时只能估算；图像识别可能误判；家具碰撞采用占地近似。人工设计支持离散采样的门扇开启范围、柜前、床边和椅后空间建议，不提供完整寻路、精确碰撞求解或施工结构审核。建议可定位且不阻止保存。公开展示应说明原图质量、人工调整与是否完成家具交付。

## 2026-11-02 质量与性能回归

新增 `scripts/benchmark_quality.py`，在 `data/quality-benchmarks/` 隔离存储固定构造图、期望几何、真实 AI 结果及阶段耗时。使用已配置服务，会产生真实模型请求；不上传用户项目图片。检查外轮廓 IoU、面积、房间位置、卧室数及门窗数量和位置，机器检查不能替代人工确认。

```sh
python scripts/benchmark_quality.py --help
python scripts/benchmark_quality.py --model gpt-6.2-astra --mode precise --cases clear,concave --review-mode preview
python scripts/benchmark_delivery.py --run data/quality-benchmarks/<本轮目录>
```

精细识别验收会使用工作台已安装的本地分割模型。默认停在结构核对，传入 `--review-mode preview` 可以验证自动出图。每个任务的 `source-alignment.json` 会在本地推理成功时记录 `local_segmentation.provider`，交付范围见 `manifest.json` 的 `delivery_status`。

浏览器打开方案预览时可临时添加 `diagnostics=1`，在画布 DOM 的 `data-frame-metrics` 读取交互采样。仅本地内存记录，不上传或长期保存；不同设备、视口、GPU 负载下不可直接比较。实测结果及测试边界见 [本轮优化记录](optimization-20261102.md)。

## 自动检查与性能记录

GitHub 推送及 PR 会运行 `.github/workflows/checks.yml`：后端测试、前端测试、生产构建和独立浏览器验收。仅使用模拟 AI 与临时数据，不需要用户密钥。未推送前不会触发远程 CI。

`python scripts/report_pipeline.py` 汇总已有任务的阶段耗时，按策略版本、模型、强度、缓存命中和结果分别统计中位数与 P95，不触发 AI 调用。样本少于 10 条时仅用于排查，不作为跳过复核的依据；准确性仍需对照固定原图人工验收。

三维拖动只降低像素比例，结束约 220 ms 后恢复；模型与灯光保持一致，截图前强制恢复清晰度。验证时分别记录拖动帧耗时、首次加载及缓存再次加载，不承诺固定加速比例。

## 建筑构件与文档更新验证（2026-10-28）

### 后续收尾：实时编辑、文案与公开演示

- 前端全量 221 项通过，生产构建通过；构建仍提示 Three.js 分包超过默认 500 kB 阈值，不影响构建完成。
- 后端全量首次 628 项通过、1 项真实建模冷启动等待超时；为该集成测试单独增加等待上限后，渐进生成与恢复专项 7 项全部复验通过，保留原有实际 GLB、交付顺序和状态断言。未把初次全量运行记录成全绿。
- 独立浏览器预上线验收通过：常规流程 7 组、异常恢复 4 组、渐进生成与继续任务 2 组，页面异常为空。真实建模及素材首次索引等待与功能断言分开，避免将测试框架默认等待时间当作产品性能指标。
- 清理过时软装分类分支和无用 Python 导入；`ruff` 的 F401/F841 检查、Git 空白检查、Markdown 本地链接、发布资产与忽略规则检查通过，候选文件扫描未发现疑似密钥。
- 四份公开 GIF 更新为当前示例和页面操作，AI 接入演示没有输入凭据或调用真实服务。Windows 本机验证；远程 CI、Mac 实机与真实 AI 识别质量未由本轮测试代替。

### 前序验收

- 后端全量 609 项通过，前端全量 204 项通过，生产构建通过。
- 建筑构件专项浏览器检查通过：五类 17 个样板、门窗安装与替换、墙段适配、撤销、重叠保护、旧服务提示、手机布局及墙面立体材质。
- `pnpm test:prelaunch` 通过：常规流程 7 组、异常恢复 4 组、渐进生成与继续任务 2 组，页面异常为空。同步修正了验收脚本中环境菜单和新建页标题的过期定位。
- 本次验证在 Windows 上完成，AI 使用测试替身；实际 GLB 由正式建模器生成并校验。Mac 与远程 CI 的状态以推送后的真实运行结果为准。

## 历史验证记录（2026-10-26）

- 生成、工作流及可靠性专项 49 项通过，补充后渐进生成专项 7 项通过，合计覆盖 52 项不同测试。
- 前端单元测试 137 项通过，生产构建通过。
- 隔离浏览器：常规流程 7 组、异常恢复 4 组、渐进生成与继续任务 2 组通过，页面异常为空；真实 GLB 初稿截图已人工查看。
- 上述验证在 Windows 上完成，AI 使用测试替身。Mac CI 已配置，不把尚未执行的 CI 描述为通过。
- 详细边界见 [本轮记录](progressive-generation-20261026.md)。历史更大范围的测试结果见各轮记录，不能替代本次代码的验证范围。

---

[← 文档中心](README.md) · [返回项目首页](../README.md)

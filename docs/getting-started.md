[项目首页](../README.md) / [文档中心](README.md)

# 开始使用

<sub>LayoutSculpt / 使用指南</sub>

<details>
<summary>本页导航</summary>

- [环境要求](#环境要求)
- [首次安装与启动](#首次安装与启动)
- [连接你的 AI](#连接你的-ai)
- [数据与维护](#数据与维护)
- [下一步](#下一步)

</details>

从准备本机环境，到打开第一个空间。这里集中说明安装、启动、AI 连接、开发端口和数据备份。

## 环境要求

| 依赖 | 说明 |
| --- | --- |
| Node.js | 22+ |
| pnpm | 前端依赖和项目命令，使用 `pnpm-lock.yaml` |
| Python | 3.11+；当前固定依赖在 Windows、Python 3.13.5 下验证 |
| AI 来源 | 本机已登录的 Codex CLI，或在「AI 接入」中连接 DeepSeek API；户型识别需支持图片理解的模型 |
| 验收浏览器 | Windows 默认 Edge，Mac 默认 Playwright Chromium；日常使用支持 WebGL 的浏览器 |

Codex 可复用本机环境，也可由项目准备独立 CLI、配置与登录；独立模式不复制原登录凭据、不修改全局模型配置。Blender 仅用于可选的离线家具源工程制作。

## 首次安装与启动

以下命令在 Windows PowerShell 中运行，项目目录可放在 D 盘：

```powershell
git clone git@github.com:Li-Rui-Zhe/LayoutSculpt.git D:\LayoutSculpt
cd D:\LayoutSculpt
pnpm install --frozen-lockfile
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements-dev.txt
pnpm build
pnpm start
```

打开 **http://127.0.0.1:8000/**。API 文档：http://127.0.0.1:8000/docs。

安装并构建后，Windows 日常使用只需双击项目根目录的 **启动工作台.cmd**：自动检查、启动并打开页面；当前项目已经运行时直接复用。成功后启动窗口自动关闭，后台继续运行。遇到问题才显示简短原因、重试与日志入口。也可使用 `pnpm launch` 打开启动窗口（需要 Python 的 Tk 组件）。

`pnpm start` 使用单个 FastAPI 进程同时提供构建页面和 API，只监听本机，并自动打开浏览器；加 `--no-browser` 可关闭自动打开。修改前端后需重新 `pnpm build`。终端 Ctrl+C 只关闭该次命令新启动的服务，不关闭已经运行并被复用的服务。

同为 Windows、Python 3.13.5 的环境，可用 `backend/requirements.lock.txt` 替代范围依赖文件安装，复现已验证的 Python 包版本。其他环境使用 `requirements-dev.txt` 并运行测试。

<a id="intel-mac"></a>

macOS 安装时，请在项目目录重新创建 Python 环境。Intel Mac 安装 `cryptography` 时若提示需要本地编译，请先准备 Command Line Tools、Rust 和 OpenSSL 3。若编译器无法定位 OpenSSL，可在当前终端设置 `OPENSSL_DIR`，指向含有 `include/openssl` 与 `lib` 的安装目录，再执行依赖安装命令。

```sh
pnpm install --frozen-lockfile
python3 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements-dev.txt
pnpm build
pnpm start
```

启动脚本优先使用项目 `.venv`，找不到时在 macOS 优先查找 `python3`。本机 Codex 优先读取 `CODEX_CMD` / PATH，并补充常见 Homebrew 安装路径；需要时在 `.env` 中指定完整路径。Windows 已完成本机验收；CI 已配置 Windows、macOS Intel / Apple Silicon 检查，尚需实际运行确认，Mac 桌面使用体验仍待实机验收。Mac 浏览器验收前执行 `pnpm exec playwright install chromium`。

## 连接你的 AI

在左侧打开「AI 接入」，选择 DeepSeek API 或 Codex。顶部会展示保存的来源、具体模型与密钥脱敏标识；选择模型后点击保存，新任务使用新的默认配置。

DeepSeek 的完整密钥不回显；留空保留旧密钥，更换时再填写。户型识别需要视觉模型，只有文字能力的模型仍可用于无参考图的家具和材质创作。完整说明见 [AI 接入](ai-connections.md)。

### 开发模式

```powershell
pnpm dev:all
```

前端 http://127.0.0.1:5173/，后端 http://127.0.0.1:8000/。也可在两个终端分别运行 `pnpm dev` 与 `pnpm dev:api`。开发模式与 `pnpm start` 共用 8000 端口，选择一种后端启动方式。

如果 5173 已被其他项目占用，在项目 `.env` 设置 `STUDIO_FRONTEND_PORT=5176` 并重启前后端。Vite、启动脚本和后端写入来源校验共用此配置，只允许配置的开发端口与 8000 页面，不会自动放行其他本机端口。不要单独传 `--port`。`pnpm start` / `pnpm dev:api` / `pnpm dev:all` 会先识别端口上的项目：同一项目与数据目录可复用，其他程序或旧版本无法确认身份时提示原因，不自动结束进程、不自动跳到其他端口。普通使用仍可直接打开 http://127.0.0.1:8000/。

连接异常时网页只显示一条可关闭的提示，可点击重新检测；检测不会刷新页面或清空编辑，不自动重放生成、删除等操作。若更换端口，请先备份未同步内容，浏览器草稿不能跨端口自动迁移。启动日志保存在 `data/logs/`；可以运行 `pnpm start --check` 只检查服务，不启动或关闭任何进程。服务身份检测用于防止误连，不替代用户认证；本项目仍面向本机单人使用。

<details>
<summary><strong>配置本机模型、超时与数据目录</strong></summary>

### 配置

AI 来源在「AI 接入」页面选择并保存；选择 Codex 时可继承本机登录和模型配置，选择 DeepSeek API 时使用接入页保存的连接。需要覆盖项目环境选项时：

```powershell
Copy-Item .env.example .env
```

| 变量 | 默认值／用途 |
| --- | --- |
| `CODEX_CMD` | 可选，指定已经安装的 CLI 路径；默认从 PATH 查找 |
| `CODEX_MODEL` | 可选，项目优先使用的模型，不改全局配置 |
| `CODEX_EFFORT` | `medium`，按实际模型能力适配 |
| `CODEX_TIMEOUT_SECONDS` | `1800`，单阶段 AI 总预算，包含修正和重连；`0` 表示不限时 |
| `AI_REVIEW_TIMEOUT_SECONDS` | `300`，可选 AI 复核上限，不超过阶段预算 |
| `AI_CACHE_ENABLED` | `true`，复用完全匹配且通过当前校验的阶段结果 |
| `MODEL_TIMEOUT_SECONDS` | `180`，本地模型构建等待上限 |
| `JOB_CONCURRENCY` | `2`，同时处理任务上限 |
| `STUDIO_FRONTEND_PORT` | `5173`，前端、启动器和后端共同使用的开发端口 |
| `STUDIO_DATA_DIR` | 项目 `data/`；可指定其他本地数据目录 |

Windows 下，未显式设置 `HTTP_PROXY`、`HTTPS_PROXY` 或 `ALL_PROXY` 时，CLI 子进程继承启用的系统手动代理；不修改系统设置。修改代理后重启项目。

生成页面从所选 AI 来源获取实时模型目录，可手动刷新。户型识别要求模型支持图片，实际权限取决于账号及服务商。失败后默认沿用原设置，在同一任务里“继续生成”；更换模型与推理强度通过次级入口建立独立新版本，不会静默替换模型。`.env`、登录文件及 API 密钥不得提交仓库。

</details>


## 数据与维护

升级前停止服务，备份整个 `data/` 及本机 `.env`；恢复时停止服务并整体还原，保持任务数据库与检查点对应。浏览器未提交草稿需另行保存为模型版本。

仓库包含代码、说明和必要公共资产，不包含用户任务原图、生成成果、数据库、缓存、日志、CLI 安装或本地凭据。若配置项目目录外的数据位置，也应自行备份并排除于 Git。


### 本机备份与缓存

“使用帮助 → 本机数据与备份”可查看占用、安排备份或恢复。数据版本升级前自动备份；手动安排的备份、恢复在下次启动时执行，运行期间不会覆盖正在编辑的数据。恢复前先验证文件摘要并另存当前数据，保留最近 3 份备份（正在恢复的来源额外保留）。不包含 `.env`、API 密钥、Codex 登录及尚未同步的浏览器草稿。备份在同一磁盘的 `data/backups/`，不能替代异盘备份。

AI 缓存每 6 小时检查，最多保留 30 天及 512 MB；清理不会删除项目、生成成果或用户素材，首次重新分析可能稍慢。启动数据操作失败会停止加载数据，原数据保留；可在日志中查看原因。

开发者：涉及数据库或数据格式变化的发布必须更新 `backend/app/data_maintenance.py` 的 `DATA_VERSION`，在迁移前触发备份。

当前为本地单人产品，尚不提供多人账号隔离、云端调度、完整寻路、精确门扇扫掠或施工安全判断。


## 下一步

- [设计工作流](design-workflows.md)：上传户型、核对结构、编辑与保存。
- [AI 接入](ai-connections.md)：来源、模型、登录和密钥。
- [测试说明](testing.md)：开发验证与真实 AI 质量评估。

---

[← 文档中心](README.md) · [返回项目首页](../README.md)

### 本地墙体、门窗识别（可选）

精细识别可以使用本机 ONNX 模型生成墙、窗、门的像素分割。生成完成后打开「原始户型 → 原图叠加」，勾选「本地墙、门、窗分割」即可查看；玫红色短虚线标出最终平面中的无门通道。本地分割会与首次读图并行运行。程序优先用已有的原图裁切区域核对门窗，整图之外最多附带三张局部图。外轮廓在横纵两向都出现明显分歧时，详细读图会重看原图，结合本地候选坐标重新判断。AI 会对照原图复核并自动定稿。只有选择「先核对平面图」时，工作台才会在平面转三维前请你确认一次。模型或运行环境不可用时，工作台继续使用已有的识别流程。

项目内置 [LayoutLens 的固定版本代码](../backend/vendor/layoutlens/README.md)，推理、训练与导出共用该版本。日常运行只需安装推理依赖并准备 ONNX 权重。已有权重可直接放入 `data/floorplan-model/`，无需重新导出或下载另一个仓库。

使用自定义数据目录时，将权重放到该目录的 `floorplan-model/` 下。程序默认优先使用 `LayoutLens.onnx`。如果文件缺失、推理失败或分割图未通过校验，程序会尝试同目录的 `structure.onnx`。两次推理共用 45 秒等待上限。设置 `STUDIO_FLOORPLAN_MODEL` 后只使用指定文件。任务的 `source-alignment.json` 中，`local_segmentation.model` 记录使用的模型，`fallback` 标明是否在推理失败后切换了模型。自定义模型统一标为 `custom`。

模型输入是固定尺寸的 RGB float32 张量 `[1, 3, H, W]`，使用 ImageNet 归一化，输出是同尺寸的四通道 logits，顺序为背景、墙、窗、门。LayoutLens 还提供原版参考输出，用于检查镜像融合前后的门窗位置。可以在独立的 Python 3.13 环境安装运行依赖。

Windows PowerShell：

```powershell
py -3.13 -m venv data\floorplan-runtime
.\data\floorplan-runtime\Scripts\python.exe -m pip install -r backend/requirements-floorplan.txt
```

macOS：

```sh
python3.13 -m venv data/floorplan-runtime
data/floorplan-runtime/bin/python -m pip install -r backend/requirements-floorplan.txt
```

本地户型分割在所有平台统一使用 ONNX Runtime 的 CPU 后端，无需配置显卡。旧配置中的 `STUDIO_FLOORPLAN_DEVICE=auto` 也会使用 CPU。使用自定义数据目录时，模型和识别环境也跟随数据目录，可分别用 `STUDIO_FLOORPLAN_MODEL` 和 `STUDIO_FLOORPLAN_PYTHON` 指定绝对路径。

如果使用 OpenBIM FloorPlan AI M2-DA，可以从官方 v1.0.0 发布页下载 `M2_DA_FT_v2_best.pt`。该文件的 SHA-256 为 `cd7f41460ca1d3cc99bca9c61db8ac83d0381ddec385d55257e3ccb99967ffd7`。请按权重和训练数据的许可核对使用范围。[官方权重](https://github.com/Chunling1/OpenBIM-FloorPlan-AI/releases/tag/v1.0.0)

在单独的导出环境安装 `torch`、`torchvision`、`onnx` 与 `segmentation-models-pytorch`，然后运行 `python scripts/export_floorplan_model.py M2_DA_FT_v2_best.pt data/floorplan-model/structure.onnx`。之后在新建页上传户型即可自动启用。核对浅色隔墙时，程序会跳过门窗位置，对照原图中连续线迹的宽度、两侧底色和模型分割结果。墙线过细、错位或缺失时仍会保留疑点。

### 在 CPU 上微调 M2-DA 分割层

在独立训练环境中，从项目根目录运行以下命令。示例使用 `data/training` 下的 `images/train`、`images/val` 存放 PNG，`labels/train`、`labels/val` 存放同名 TXT。每行是 YOLO 多边形标注，先写类别编号，再写取值在 `[0, 1]` 范围内的顶点坐标对。训练脚本会拒绝越界标注。0 代表墙，1 代表门，2 代表窗。同一户型的不同画法应放在同一组，另留一批图做最终测试。

```sh
python -m pip install -r backend/requirements-floorplan.txt onnx scipy
python -m scripts.train_floorplan_head data/floorplan-model/structure.onnx data/training data/runs/m2da-01
```

每轮从原始单输出模型开始，使用新的输出目录。脚本冻结特征提取层，训练最后一层的 580 个参数。训练时单独采样原模型漏识别、误报或分错类别的门窗像素，再按各区域真实占比加权。`validation.json` 记录墙、窗、门的交并比、精确率和召回率，以及逐扇匹配的命中、误报和单图退步清单。

候选模型的平均交并比须同时高于原模型与原模型加镜像复核的结果。各类像素指标须达到原版水平。脚本按原图长边的 1.5% 作为中心匹配容差，逐扇一对一匹配。任何一张验证图的门或窗命中数减少、误报增加，都会分别记入 `lost_hits`、`added_false_positives` 并淘汰该组合。通过筛选的组合中优先导出平均交并比退步图最少的一组。

候选模型保留原始分割层作为第二个输出。CPU 推理时，原图与水平镜像的输出按 7 比 3 对齐合并。程序按类别和中心坐标逐一核对门窗，遇到消失、偏移或粘连时，先在对应区域恢复原版结果。若新轮廓覆盖原框内至少 70% 的同类像素，则尝试保留原框四边并修复框内轮廓。修复后重新核对门窗位置和各类像素交并比。若仍有冲突或某个已有类别的交并比低于 80%，依次尝试局部恢复版和整张原版。

补全一扇门需要原版门像素覆盖候选门像素的至少 20%，且两个视角均有同一位置的门，边框各边偏差最多 2 个分割像素。新增门的长边至少为短边的两倍。原版已识别至少三扇门时，若候选长边和短边都小于同图门对应边长中位数的一半，则跳过该碎片。

原版识别出至少三扇门时，程序还会沿候选门的长边方向检查两端是否都有墙体。搜索距离取候选门跨度与全图门跨度中位数中的较大值。验证报告的 `plan_openings` 记录整图门窗全对率、漏检图数和误报图数，统计全部符合尺寸条件的门窗。

双输出模型完成上述检查后，会用原图里的水平或垂直双线符号补窗。候选两端须有实墙，同图中须有厚度相近的已识别窗。若与门冲突，须有两处参照，且门独立、覆盖候选区域至少一半。补回的窗不能继续充当参照。训练验证与网站推理都先将透明背景合成白底。

将 `STUDIO_FLOORPLAN_MODEL` 指向 `LayoutLens.onnx` 的绝对路径，通过项目入口用独立样本复测。已有模型可直接使用原文件名加载。单独读取 ONNX 第一个输出会跳过上述保护。无门通道仍由原图结构识别和几何检查处理，评测时还要检查预标通行线与最终三维成品。

[项目首页](../README.md) / [文档中心](README.md)

# 公开仓库内容

<sub>LayoutSculpt / 开发与维护</sub>

<details>
<summary>本页导航</summary>

- [项目简介](#项目简介)
- [保留](#保留)
- [不分发](#不分发)
- [本地备份](#本地备份)
- [Git 历史](#git-历史)
- [参赛展示](#参赛展示)
- [提交配置](#提交配置)
- [仓库地址与上游](#仓库地址与上游)
- [源码布局](#源码布局)

</details>

仓库用于展示、运行和复现“LayoutSculpt”，保留产品代码、必要资产、测试及使用说明。

## 项目简介

支持 Codex 与 API 接入的开源 AI 空间设计工作台，涵盖户型识别、交互式 3D 编辑、建筑构件与灯具、家具与墙地面 DIY、素材管理及 GLB 导出。

该文案与 `package.json` 的 `description` 保持一致，用于仓库 About / Description 等对外介绍。API 接入范围以 [AI 接入说明](ai-connections.md) 为准。

## 保留

- React / Three.js 前端、FastAPI 后端和项目 AI 契约。
- 115 款运行时家具 GLB（55 个品类，目录 3.5.0）、76 种通用白模及预览图、当前首页设计示例、材质与上传演示户型。
- pnpm 锁文件、Python 依赖及已验证环境的依赖快照。
- 单元测试、真实 GLB 校验、浏览器检查及基准测试脚本。
- 可选离线家具制作代码，用于重建本地源工程。

运行时 GLB 是产品依赖，不属于可删除的临时生成物。删除家具资产会影响新户型生成，删除当前示例会影响首屏。

## 不分发

- 用户上传图、任务成果、数据库、检查点、缓存和本机日志。
- 本机模型权重（含 `.onnx`、`.onnx_data`）、环拍中间帧和用户导出的 SPLAT、PLY。项目内置的 SPLAT 示例在 `.gitignore` 中按文件名放行。
- 旧品牌界面截图、开发期间的视觉验收图片与个人任务流水。
- 旧示例 `apartment.glb` 及 Blender 源工程。
- 可再生的 `.blend` 文件、Blender 安装包及项目单独的 CLI 安装。
- npm / Yarn 锁文件；本项目统一使用 pnpm。
- 环境文件、账号登录信息和密钥。

`.gitignore` 负责阻止这些本地文件被重新加入。根目录的 `.ignore` 给 ripgrep 等搜索工具使用，略过二进制模型、家具缩略图、材质贴图和文档配图，保留目录索引与 SVG 源文件。已发布的 GIF 和 WebP 仍由 Git 跟踪，录制原始帧和浏览器测试报告在忽略范围内。新增对外截图时使用 `docs/images/`，仅放当前产品、有明确说明的图片，不堆积开发截图。

### README 展示素材

README 使用轻量 SVG 横幅、八段实机 GIF 与对应 WebP 静态封面。顺序为「空间预览 → 户型图转 3D → 白模与原图对照 → 家具素材 → 材质搭配 → 家具创作 → 模型接入 → 高斯溅射」，统一宽度、章节编号和字幕。接入页采用紧凑画幅展示模型选择与保存状态。浏览器偏好减少动态效果时展示静态封面。

空间采用当前「林间光庭」，家具素材组从仓库读取高靠背三人功能沙发、四抽储物双人床和单槽沥水厨房地柜的 GLB，家具创作组采用内置玄关柜模板。AI 接入页使用示例模型、`DEMO` 密钥标识和浏览器内存中的演示设置，展示保存与未保存状态。录制使用隔离的任务列表、素材列表与草稿。原始帧、中间文件和检查报告默认保存在 `data/readme-recording/`。

在项目根目录运行 `pnpm build` 和 `pnpm start`，再开一个终端录制样板间、材质、家具、DIY、AI 接入和高斯溅射演示。高斯溅射使用内置的青绿扶手椅，演示旋转查看、修改高度和从历史记录找回作品。另两段户型演示需要已完成的示例任务，录制方法见下文。

```sh
node scripts/review/record_readme.mjs
python scripts/build_readme_gifs.py
```

Python 使用项目 `.venv`，Windows 可执行 `.venv\Scripts\python.exe scripts/build_readme_gifs.py`。录制默认连接 `http://127.0.0.1:8000`，可用 `STUDIO_BASE_URL` 指定已有项目服务。单独重录可在命令末尾加 `showcase`、`materials`、`furniture`、`diy`、`ai-connections` 或 `gaussian`。录制和编码可通过同一个 `README_RECORDING_DIR` 指定目录。整组通过后，清单标记为 `complete`，编码器据此生成 GIF、静态封面和检查报告。字体优先使用 Windows 微软雅黑或 macOS 苹方。若本机已安装 Chrome，可以设置 `REVIEW_BROWSER_CHANNEL=chrome` 使用该浏览器录制。

「户型图转 3D」回放同一张合成测试图的原图、本地分割、最终平面和实际导出的 GLB。重录这一段时，将 `STUDIO_DATA_DIR` 指向已完成的合成质量基准工作区副本，启动该副本的工作台，并将 `STUDIO_BASE_URL` 指向其地址。选择有本地分割和成品 GLB 的案例，运行以下命令。第一条命令的两个参数分别是该轮报告路径和报告中的案例名。

```sh
node scripts/review/record_recognition.mjs <报告路径> <案例名>
python scripts/build_readme_gifs.py recognition
```

「白模与原图对照」使用仓库的 `public/sample-floorplan.png`。先用这张图完成一个真实漫游任务，再取地址栏中的 `project` 值执行下列命令。录制脚本会核对任务原图，只截取白模画布，草稿写入隔离在浏览器内存中。

```sh
node scripts/review/record_white_model.mjs <任务ID>
python scripts/build_readme_gifs.py white-model
```

详细用法移至 [设计工作流](design-workflows.md)，相关功能截图放在 `docs/images/` 并由文档引用。日常反馈与可选的私密报告入口见根目录 [SECURITY.md](../SECURITY.md#中文)。

## 本地备份

本轮移除的文件归档在本机被忽略的 `data/repository-cleanup/`，不属于仓库交付内容。需要编辑家具源工程时，使用 [资产制作说明](../assets/furniture/README.md) 重建。

## Git 历史

本轮清理移除的是分支当前版本的文件。旧提交中的历史文件仍可通过 Git 历史查看；普通删除不会缩小已有历史。比赛若要求完全不包含旧文件历史，需要另建干净的提交仓库或单独整理历史，不能把当前目录清理描述为历史清除。

## 参赛展示

以 [中文 README](../README.zh-CN.md) 为安装和功能入口，提供实际运行演示。介绍时区分原创设计示例、真实 AI 识别结果和人工调整结果；几何一致性校验不能代替原图识别准确性评价。参赛材料另按比赛要求准备，不把内部调试记录当作产品文档。

## 提交配置

`.gitignore` 排除本机数据、认证、依赖、构建输出和临时验收文件；`.gitattributes` 规定文本 LF、Windows 启动脚本 CRLF，GLB 和图片不做换行转换；`.editorconfig` 为编辑器提供一致格式。必要资产与依赖锁文件仍需跟踪。提交操作见 [贡献说明](../CONTRIBUTING.zh-CN.md)。

## 仓库地址与上游

项目维护在 [Li-Rui-Zhe/LayoutSculpt](https://github.com/Li-Rui-Zhe/LayoutSculpt) 与 [L-rui-zhe/LayoutSculpt](https://github.com/L-rui-zhe/LayoutSculpt)。文档与代码可以在两处使用，`origin`、`upstream` 只是各自本地配置的名称，不表示固定账号。普通克隆通常将所克隆仓库命名为 `origin`；提交前用 `git remote -v` 核对目标，只推送约定的仓库，不自动同步另一账号或强制覆盖远端。

GitHub About / Description 是仓库设置，推送 `package.json` 不会自动更新它。已登录 GitHub CLI 的维护者可运行 `gh repo edit <账号>/LayoutSculpt --description "<上方项目简介>"`，或在仓库首页 About 旁的设置中更新。不要将 GitHub 令牌写入项目配置。

## 源码布局

| 目录 | 作用 |
| --- | --- |
| `frontend/src/` | React 界面、编辑器、Three.js 预览与 AI 接入 |
| `backend/app/` | API、AI 适配、校验、GLB 构建、任务与数据 |
| `assets/` / `public/` | 公共模型、材质、示例和图标 |
| `skills/` | AI 角色契约与提示 |
| `scripts/` | 启动、资产制作、录制与验证 |
| `docs/` | 使用、实现与历史记录 |
| `data/` | 本机任务、草稿、缓存与报告；不分发 |

---

### 扩展工作台

| 修改目标 | 实现入口 | 验证方式 |
|---|---|---|
| 增加 AI 服务 | 在 `shared/ai-providers.json` 声明前缀和识别方式，在 `backend/app/ai_providers.py` 注册适配器。网络请求、凭据和供应商特有错误留在各自的实现中 | 检查未知前缀是否被拒绝、模型列表与生成是否使用同一供应商。新增密钥时要按服务隔离存储 |
| 增加语言 | 在 `shared/languages.json` 登记语言标签与提示词名称，补齐界面、报告、素材和 AI 文案 | `pnpm test:frontend` 和 `node scripts/prelaunch.mjs --bilingual`，新语言另加界面验收 |
| 修改任务接口 | FastAPI 请求模型和 `api/history.py` 的 `JobResponse` 定义任务契约，前端 `projectRequests.ts` 负责提交 | `pnpm typecheck` 和后端接口测试 |
| 修改全景生成 | `interior_image.py` 校验请求并执行渲染，`interior_queue.py` 管理排队、暂停、恢复与取消，`interior_image_gallery.py` 持久化结果 | `node scripts/prelaunch.mjs --panorama`，覆盖单房间、全屋和移动端 |
| 扩展编辑器 | `useEditorSelection.js` 保存选取状态，`editorCommands.js` 提交操作，`layoutValidation.js` 检查布局，`cameraControls.js` 控制相机 | `node scripts/prelaunch.mjs --placement`，验证平面与三维放置、撤销和导出 |
| 扩展 GLB | 在 `glb_materials.py` 管理材质，在 `glb_walls.py` 生成墙段，`glb_builder.py` 组织场景并导出 | `backend/tests/test_glb_builder.py` 和 `backend/tests/test_consistency.py` |

[← 文档中心](README.md) · [返回项目首页](../README.md)

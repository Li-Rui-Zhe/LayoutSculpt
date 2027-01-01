<p align="center"><a href="README.md">English</a> | <strong>简体中文</strong></p>

<p align="center">
  <img src="docs/images/header.svg" alt="造个家 LayoutSculpt · 从户型图到可编辑的三维空间" width="100%" />
</p>

<p align="center">
  <a href="#quickstart"><img src="docs/images/quickstart.svg" width="50%" alt="开始使用" /></a><a href="docs/README.md"><img src="docs/images/guide.svg" width="50%" alt="文档中心" /></a><br />
  <a href="#workflow"><img src="docs/images/nav-plan.svg" width="20%" alt="户型识别" /></a><a href="#white-model"><img src="docs/images/nav-tour.svg" width="20%" alt="白模漫游" /></a><a href="#furniture"><img src="docs/images/nav-furniture.svg" width="20%" alt="家具库" /></a><a href="#connections"><img src="docs/images/nav-ai.svg" width="20%" alt="AI 接入" /></a><a href="#gaussian"><img src="docs/images/nav-gaussian.svg" width="20%" alt="高斯溅射" /></a>
</p>

**造个家 LayoutSculpt** 是一款在本机运行的开源 AI 空间设计工作台。上传户型图，先看房间和门洞，再到室内环顾，或直接移动家具、调整墙面和地板，最后导出三维模型。

第一次使用，可以先打开 **示例空间**，试着转动样板间、切换光照和查看俯视图。这些操作无需配置 AI。

工作台默认使用简体中文。点击顶栏的 **EN** 或 **中文** 切换语言，浏览器会记住选择。内置家具和材质支持中英文搜索。内置家具的默认名称随界面切换，用户和素材作者自定义的名称保留原文。切换语言时会保留草稿。

新任务将你的原始要求和当前界面语言一起交给 AI。继续已有任务时沿用创建时的语言。如果早期项目缺少继续生成所需的结构数据，请用原户型图新建任务。

<a id="preview"></a><a id="workspace"></a>

## 01 / 逛一逛林间光庭

<p align="center">
  <a href="docs/images/showcase.gif">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/workbench.webp" />
      <img src="docs/images/showcase.gif" alt="真实三维演示：旋转林间光庭，切换日落和夜晚，查看露台与俯视布局" width="100%" />
    </picture>
  </a>
</p>

<p align="center"><sub>原创样板间 · 93.2 ㎡ · 7 个功能分区<br />晴天、日落和夜晚共用同一套模型。点「房间」可直接定位花园露台、客厅或主卧。</sub></p>

<a id="workflow"></a>

## 02 / 从户型图生成三维空间

在「新建方案」里选用途，上传 PNG、JPEG 或 WebP 户型图（最大 20 MB）。选择支持图片的模型后，AI 会自动识别、复核和建模。想亲自检查墙线和门窗，可选择「先核对平面图」并点击「开始识别户型」，流程只在建模前暂停一次。

| 新建时选择 | 生成后可以做什么 |
| --- | --- |
| **真实漫游** | 打开整屋白模，与原图并排核对，或进入房间环顾。需要写实效果时，再生成单个房间或整屋全景。 |
| **自主 3D 模型** | 打开三维设计，调整布局、家具和材质，保存方案或导出 GLB。 |

**生成过程中能做什么？** 默认选择「自动生成」。工作台同时搭建房屋和规划家具。建筑初稿先完成时，可以旋转查看墙体、门窗并对照原图。家具完成后会自动切换到最终模型。

如果部分房间缺少主要家具，工作台会尝试补放，并检查开门和通行空间。仍有缺项时，先交付可用的模型。点「继续布置家具」会基于已保存的方案新建版本，保留原方案和草稿。

**怎么导出修改后的方案？** 在「交付成果」点「更新并导出成果包」。下载后点「打开新版本」，就能预览修改后的模型、下载单项文件或导出效果图。切换前，页面展示的是原版本。

报告标题、图纸标题和家具清单表头跟随界面语言。项目名、房间名和已保存的设计说明保留原文。中英文导出的成果包都能重新导入。

<p align="center">
  <a href="docs/images/recognition.gif">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/recognition-poster.webp" />
      <img src="docs/images/recognition.gif" alt="同一张三卧测试户型的原图、墙门窗分割、无门通道标记与三维成品回放" width="100%" />
    </picture>
  </a>
</p>

演示回放的是同一张合成测试图的实际生成结果。打开成品的「原始户型 → 原图叠加」可对照最终墙线和开口，玫红色短虚线表示无门通道。装有可选 CPU 小模型时，还能勾选「本地墙、门、窗分割」查看它提供的像素证据。小模型只标墙、门、窗，通道由精细识别结合原图判定。

使用 DeepSeek 精细识别时，工作台会自动结合本地分割和原图校准墙线及门窗位置。浅色墙会参考两侧背景的明暗差。墙线证据不足时，工作台会跳过自动校准并提示核对。首次精细识别会自动下载 [LayoutLens v0.2.0](https://github.com/Li-Rui-Zhe/LayoutLens/releases/tag/v0.2.0) 模型（93.2 MiB）并按需安装推理依赖。安装失败仍可继续 AI 读图。[离线安装与关闭下载](docs/getting-started.md#本地墙体门窗识别可选)

如果下载失败，请到「AI 接入 → LayoutLens」检查状态。检查网络或代理后点击「重试下载」，也可以通过「GitHub 下载」获取 `LayoutLens.onnx`，再点「导入文件」。显示「已就绪」后，下次精细识别会自动使用该模型。设置 `STUDIO_FLOORPLAN_AUTO_INSTALL=0` 可关闭自动安装，`STUDIO_FLOORPLAN_DEVICE=cpu` 可指定使用 CPU。

[精细识别与原图对照 →](docs/source-evidence-recognition.md)　[完整生成流程 →](docs/ai-pipeline-design.md)

<a id="white-model"></a>

## 03 / 用白模核对户型，按房间生成全景

**白模是用来核对布局的三维草图。** 家具和材质经过简化，方便判断房间比例、家具位置和过道宽度。选好装修风格后，生成写实全景就能查看材质、配色与光影。

打开「整屋俯视」里的「原图对照」，点「垂直俯视」看墙线和开口，或拖动白模观察空间。下面的白模由仓库自带的示例户型生成。

<p align="center">
  <a href="docs/images/white-model.gif">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/white-model-poster.webp" />
      <img src="docs/images/white-model.gif" alt="打开原始户型与白模对照，切换正上方视角，再旋转模型查看房间" width="100%" />
    </picture>
  </a>
</p>

切到「室内白模」就能进入房间。需要写实效果时，选择全屋风格，再生成本房间或整屋全景。工作台为同一视角准备白模和家具区域图，让生图模型知道沙发、床、门窗各在哪里。

白模生成时可在进度栏点击「停止生成」，稍后点「继续生成」接着做。生成全景时，「停止生成」会停下当前方案正在生成和排队的房间，保留已完成的全景。想让当前房间做完，可点「仅停止排队」。

全景和效果图共用本机生图队列。其他方案正在生图时，可以先把整屋全景加入队列，单间生成按钮会在空闲后恢复。若有多个方案排队，点击「恢复所有方案的全景队列」会一起恢复。

想换布局，点击「调整布局」，移动家具后选择「保存并返回漫游」。工作台逐间核对白模和已有全景。点击「更新受影响的全景」只重做需要更新的房间。

[漫游操作与写实全景 →](docs/room-tour.md)

<a id="furniture"></a>

## 04 / 选家具，原位试换款式

<p align="center">
  <a href="docs/images/furniture.gif">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/furniture-poster.webp" />
      <img src="docs/images/furniture.gif" alt="在完整素材库中旋转查看功能沙发、储物双人床和水槽地柜" width="100%" />
    </picture>
  </a>
</p>

<p align="center"><sub>看沙发的侧面轮廓、床架的抽屉位置和厨房水槽的台面布局。</sub></p>

在「编辑布局」中，平面和三维都能直接点选对象。连续点击同一位置可以切换重叠对象，选中后再拖动即可调整位置。切换视图时会保留选中的对象。

素材库提供 **115 款内置家具、55 个品类、10 个空间分类**。按用途、风格或外廓尺寸筛选，旋转检查结构，再放进方案试摆。可直接搜索「沙发床」「储物床」「薄鞋柜」「温莎椅」等常用名称。在「3D 设计」中选中一件家具，点「更换款式」先看新款能否放下，确认后可撤销或重做。

在「素材库 → 三维模型 → 查看白模模板」可浏览 30 款常用品，搜索覆盖全部 **76 种通用白模**。真实漫游按用途和形状自动匹配生图模板。两张不同饰面的双人床可以共用轮廓，椭圆餐桌和方桌则保留各自的桌面形状。

同一方案切到 3D 设计时，系统按家具用途、所在房间、安装方式和尺寸自动试配内置款式，缺少合适款式时保留原造型。试配只用于预览。想让导出的 GLB 带上具体款式，请选中家具，点「更换款式」，确认替换后点击「生成最新三维效果」。

<details>
<summary><strong>展开查看新增的 18 款家具</strong></summary>

![家具库 3.5 新增的沙发、床、餐桌椅、收纳柜及厨房家具](docs/images/furniture-collection.webp)

折叠餐桌展示单侧展开的状态，沙发床和躺椅展示收起的状态。试摆时请为展开动作留出空间。

</details>

[家具库与建模说明 →](assets/furniture/README.md#当前目录)　[家具选型与单件换款 →](docs/furniture-selection-and-replacement.md)

<a id="materials"></a>

## 05 / 对比墙面、地板和室内效果

<p align="center">
  <a href="docs/images/materials.gif">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/materials-poster.webp" />
      <img src="docs/images/materials.gif" alt="真实材质操作：更换墙面饰面，单独更换客厅地板并还原" width="100%" />
    </picture>
  </a>
</p>

<p align="center"><sub>从墙面到地板 · 从全屋到单独房间<br />点击样板查看效果，比较材质，也可以随时还原。</sub></p>

墙面支持独立饰面，地板可以按房间铺设。人工设计中保存为新版本后，导出的 GLB 会保留对应墙地面材质。素材库还提供 **17 种建筑构件与 6 款灯具**。

[墙地面创作 →](docs/surface-creation.md)　[建筑构件与阳台围护 →](docs/balcony-boundaries.md)

<a id="interior-images"></a>

### 从三维取景，生成室内效果图

在设计预览中点「取景出图」，也可以进入「室内行走」，选好角度后点「用此视角出图」。描述想看的光线、材质和生活细节。工作台调用本机 Codex 的 ImageGen，结果保存到「我的效果图」，可以下载或与三维底图并排查看。

[效果图工作室使用指南](docs/interior-image-workspace.md)

<a id="diy"></a>

## 06 / 从模板开始做一件家具

<p align="center">
  <a href="docs/images/diy.gif">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/diy-poster.webp" />
      <img src="docs/images/diy.gif" alt="真实模板编辑：选择玄关柜、应用浅橡木饰面、旋转查看并撤销" width="100%" />
    </picture>
  </a>
</p>

<p align="center"><sub>模板起步 · 调整饰面 · 旋转检查 · 撤销修改<br />以上为真实的手动模板编辑过程，不调用 AI。</sub></p>

从模板或空白设计开始，也可以描述想法，让 AI 返回可编辑的家具部件。调整尺寸、位置、形状与材质后，点「保存素材」就能放进不同户型。想保留两套设计，选择「另存为新素材」。

生成期间可以切换到另一件家具，稍后在「我的素材」查看进度。误移出的家具可在「已移出素材 · 可恢复」中找回。

[家具与素材使用 →](docs/design-workflows.md)　[家具选型与单件换款 →](docs/furniture-selection-and-replacement.md)

<a id="connections"></a>

## 07 / 连接 AI 并选择默认模型

<p align="center">
  <a href="docs/images/ai-connections.gif">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/ai-connections-poster.webp" />
      <img src="docs/images/ai-connections.gif" alt="示例配置演示：查看已保存模型、修改选择、保存并查看 Codex 入口" width="100%" />
    </picture>
  </a>
</p>

<p align="center"><sub>查看已保存来源、模型与密钥状态，明确区分未保存的选择。<br />接入页使用标注为「示例模型」的演示配置，不使用真实凭据、不发起 AI 生成。</sub></p>

可选择 **DeepSeek 官方 API**、复用本机 Codex，或为项目准备独立的 Codex 环境。户型识别和参考图创作需要支持图片的模型。纯文字模型可用于描述式家具、墙面和地板创作。写实全景与室内效果图还需要本机 Codex 的 ImageGen 能力。

首次接入 DeepSeek 时，输入 API Key 后点击「连接并使用 DeepSeek API」。首次使用 Codex 时，工作台优先检测本机 CLI 并沿用登录状态。只有找不到 CLI 或版本不兼容时，才会提示准备项目独立环境。更改默认模型后，点击「保存并使用」使选择生效。

[AI 接入与模型选择 →](docs/ai-connections.md)

<a id="gaussian"></a>

## 08 / 用一张照片生成家具模型

<p align="center">
  <a href="docs/images/gaussian.gif">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/gaussian-poster.webp" />
      <img src="docs/images/gaussian.gif" alt="拖动查看青绿扶手椅，调整摆放高度并在历史记录中查看保存的作品" width="100%" />
    </picture>
  </a>
</p>

<p align="center"><sub>单图生成的青绿扶手椅 · 拖动查看细节，保存到历史记录</sub></p>

打开 **DIY 创作 → 高斯溅射 DIY** 就能拖动旋转、全屏查看扶手椅。浏览示例和导入 SPLAT、3DGS PLY 文件都无需下载 AI 权重。

1. 完成下方安装后，选择「单图生成」，拖入一张 JPG、PNG 或 WebP 照片（最大 20 MB）即开始。建议从斜前方拍全家具，给四周留白。
2. 进度条显示本机的处理阶段和耗时，随时可以取消。工作台会把照片中能对齐的纹理补回模型表面。完成后拖动模型，重点检查由 AI 推测的背面和遮挡部分。
3. 点「摆放高度」旁的数字，输入实物高度（默认 80 厘米）。点「保存并加入家具素材库」后就能在户型中摆放，也可以直接导出 SPLAT。

放入户型时，高度范围为 2–300 厘米，宽或深超过 6 米时会等比缩小。导出 SPLAT 时保留输入高度。

生成结果和参考照片自动保存在当前浏览器、当前网站地址的「历史记录」中。重新打开会恢复最近保存的作品。手动调整后点「保存修改」。清除网站数据前请先导出模型。

<details>
<summary><strong>首次安装单图模型 · 本机 CPU</strong></summary>

先完成下方[开始使用](#quickstart)中的项目安装。在项目根目录运行对应命令，脚本将下载并校验约 3.6 GB 的权重，放在数据目录的 `furniture-model` 下。

**macOS / Linux**

```bash
.venv/bin/python -m pip install -r backend/requirements-gaussian-single.txt
.venv/bin/python scripts/setup_gaussian.py
```

**Windows / PowerShell**

```powershell
.\.venv\Scripts\python.exe -m pip install -r backend/requirements-gaussian-single.txt
.\.venv\Scripts\python.exe scripts/setup_gaussian.py
```

单图流程用透明通道、背景色或 BiRefNet 分离主体，再使用 [TripoSR](https://github.com/VAST-AI-Research/TripoSR) 的 [ONNX 转换版](https://huggingface.co/Heliosoph/triposr-onnx) 重建三维表面。高斯预览和入库网格共用同一批顶点。

</details>

<details>
<summary><strong>环拍重建与 AI 优化</strong></summary>

绕家具匀速拍一圈，保持相机高度和距离。选择一段环拍视频，或按文件名顺序上传 8–48 张照片。若想在本机用 COLMAP 解算相机位置，用上方对应的 Python 运行 `-m pip install -r backend/requirements-gaussian.txt`。缺少组件或照片对齐失败时，浏览器会尝试轮廓重建。纯色背景效果更好，透明件、反光面和隐蔽凹陷容易失真。

需要细调时填写反馈，点「AI 再优化」。已配置的 DeepSeek 或 Codex 根据重建指标和反馈选择策略，本机复用原始环拍帧计算。原版和优化版可分别调整摆放高度，切换对照后保存。

</details>

---

<a id="quickstart"></a>

## 开始使用

需要 **Node.js 22.12+、pnpm、Python 3.11+** 和支持 WebGL 的浏览器。AI 来源在工作台中配置。

以下命令通过 Git SSH 克隆仓库。如果使用 HTTPS，请将克隆地址替换为 `https://github.com/Li-Rui-Zhe/LayoutSculpt.git`。

<details open>
<summary><strong>Windows / PowerShell</strong></summary>

```powershell
git clone git@github.com:Li-Rui-Zhe/LayoutSculpt.git D:\LayoutSculpt
cd D:\LayoutSculpt
pnpm install --frozen-lockfile
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements-dev.txt
pnpm build
pnpm start
```

</details>

<details>
<summary><strong>macOS / Terminal</strong></summary>

```sh
git clone git@github.com:Li-Rui-Zhe/LayoutSculpt.git
cd LayoutSculpt
pnpm install --frozen-lockfile
python3 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements-dev.txt
pnpm build
pnpm start
```

请在当前 Mac 上创建 `.venv`，并在项目根目录运行启动命令。Intel Mac 如需从源码安装加密依赖，请参考 [macOS 安装说明](docs/getting-started.md#intel-mac)。

</details>

打开 **[本机工作台](http://127.0.0.1:8000/)**。完成安装和构建后，Windows 也可双击根目录的 **启动工作台.cmd**。

开发模式运行 `pnpm dev:all`：前端使用 `5173`，API 使用 `8000`。端口、CLI、代理、配置与数据备份见 [完整上手指南](docs/getting-started.md)。

后续启动运行 `pnpm start`，改动前端后先执行 `pnpm build`。本地服务启动后可查看 [API 文档](http://127.0.0.1:8000/docs)。

<a id="development"></a>

## 继续探索

| 想做什么 | 从这里开始 |
| :--- | :--- |
| 配置环境、连接 AI、处理启动问题 | [开始使用](docs/getting-started.md) / [AI 接入](docs/ai-connections.md) |
| 调整空间、家具、门窗和材质 | [设计工作流](docs/design-workflows.md) / [三维直接编辑](docs/live-3d-editing.md) |
| 了解实现、校验与恢复机制 | [流程设计](docs/ai-pipeline-design.md) / [测试说明](docs/testing.md) |
| 参与开发、维护资产和文档 | [贡献说明](CONTRIBUTING.zh-CN.md) / [源码与资产](docs/repository.md) |

前端使用 React 和 Three.js，后端使用 FastAPI 和 Pydantic。户型生成通过 LangGraph 与 SQLite 保存进度，家具、材质和局部复核使用 Python 异步任务。详见 [生成流程与代码入口](docs/ai-pipeline-design.md) · [文档中心](docs/README.md)。

在项目根目录运行以下检查。浏览器验收使用隔离的项目数据和模拟 AI 响应。Windows 默认使用 Edge，macOS 首次运行前请先执行 `pnpm exec playwright install chromium`。

```sh
pnpm test:backend
pnpm test:frontend
pnpm build
pnpm test:prelaunch
```

## 反馈与许可

欢迎通过 [Issues](https://github.com/Li-Rui-Zhe/LayoutSculpt/issues) 提问或提出建议；需要私下沟通的安全问题，可使用 [可选私密入口](SECURITY.md#中文)。

任务数据保存在本机；AI 推理会调用所配置的服务，图片和必要上下文可能发送给该服务。分享截图与报告前，请隐去密钥、登录信息和私人数据。

项目代码使用 [Apache License 2.0](LICENSE)，署名见 [NOTICE](NOTICE)。本地推理和训练所用的权重与数据集请参阅[第三方模型来源、用途和许可](THIRD_PARTY_MODELS.zh-CN.md)。

<p align="center">
  <a href="https://hub.xerj.org/contributors/Li-Rui-Zhe"><img src="https://hub.xerj.org/contributors/Li-Rui-Zhe/badge.svg" alt="XERJ Corpus Hub contributor" /></a>
</p>

<p align="center"><a href="#preview">返回样板间 ↑</a>　·　<a href="docs/README.md">文档中心</a>　·　<a href="CONTRIBUTING.zh-CN.md">参与改进</a></p>

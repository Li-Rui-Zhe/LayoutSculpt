<p align="center">
  <img src="docs/images/header.svg" alt="造个家 LayoutSculpt · 从户型图到可编辑的三维空间" width="100%" />
</p>

<p align="center">
  <a href="#quickstart"><strong>开始使用</strong></a>　·　<a href="#workflow">户型识别</a>　·　<a href="#white-model">白模漫游</a>　·　<a href="#furniture">家具素材</a>　·　<a href="#connections">AI 接入</a>　·　<a href="docs/README.md">文档中心</a>
</p>

**造个家 LayoutSculpt** 是一款在本机运行的开源 AI 空间设计工作台。上传户型图，先看房间和门洞，再到室内环顾，或直接移动家具、调整墙面和地板，最后导出三维模型。

第一次使用，可以先打开 **示例空间**，试着转动样板间、切换光照和查看俯视图。这些操作无需配置 AI。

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

<p align="center">
  <a href="docs/images/recognition.gif">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/recognition-poster.webp" />
      <img src="docs/images/recognition.gif" alt="同一张三卧测试户型的原图、墙门窗分割、无门通道标记与三维成品回放" width="100%" />
    </picture>
  </a>
</p>

演示回放的是同一张合成测试图的实际生成结果。打开成品的「原始户型 → 原图叠加」可对照最终墙线和开口，玫红色短虚线表示无门通道。装有可选 CPU 小模型时，还能勾选「本地墙、门、窗分割」查看它提供的像素证据。小模型只标墙、门、窗，通道由精细识别结合原图判定。

[精细识别与原图对照 →](docs/source-evidence-recognition.md)　[完整生成流程 →](docs/ai-pipeline-design.md)

<a id="white-model"></a>

## 03 / 用白模核对户型，按房间生成全景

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

<details>
<summary><strong>高斯溅射 DIY · 用环拍照片、视频或现有模型制作素材</strong></summary>

在 **DIY 创作 → 高斯溅射 DIY**，可导入 SPLAT 或 3DGS PLY，也可上传一圈 8–48 张顺序照片或一段完整环拍视频。拍摄时尽量用纯色背景，保持高度和距离，让家具四周留白。

在项目 Python 环境运行 `python -m pip install -r backend/requirements-gaussian.txt` 可启用 CPU 相机求解。纯色背景优先按颜色提取轮廓。若使用可选的 BiRefNet-general-lite 分割模型，把对应的 ONNX 权重放在数据目录的 `furniture-model/birefnet-lite.onnx`。当颜色轮廓缺失或贴边时，程序才调用模型。照片对齐后，程序结合轮廓与稀疏深度重建形状。缺少重建依赖或照片无法可靠对齐时，浏览器会回退到轮廓重建；未拍到的凹陷、透明件和反光面可能失真。

内置的松木斗柜由 24 张环拍照片重建，原始影像来自 Amazon.com 的 [Amazon Berkeley Objects 数据集](https://amazon-berkeley-objects.s3.amazonaws.com/index.html)（商品 B01MG6BPC6），按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 授权。

环拍作品可以直接保存。若要调整，可填写希望改善的部位，再点「AI 再优化」。工作台把重建指标和反馈交给「AI 接入」里配置的 DeepSeek 或 Codex，由模型选择策略，本机用同一圈素材重新重建。可以在原版和优化版间切换，保存当前预览。保存的环拍作品会在当前浏览器同时保留用于重建的帧。

可以旋转预览、按实物校准高度、保存到当前浏览器，或导出调整后的 SPLAT。PLY 导入保留基础色。选择「保存并加入家具素材库」会另外生成可放入户型的彩色网格。

</details>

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

[AI 接入与模型选择 →](docs/ai-connections.md)

---

<a id="quickstart"></a>

## 开始使用

需要 **Node.js 22+、pnpm、Python 3.11+** 和支持 WebGL 的浏览器。AI 来源在工作台中配置。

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

<a id="development"></a>

## 继续探索

| 想做什么 | 从这里开始 |
| :--- | :--- |
| 配置环境、连接 AI、处理启动问题 | [开始使用](docs/getting-started.md) / [AI 接入](docs/ai-connections.md) |
| 调整空间、家具、门窗和材质 | [设计工作流](docs/design-workflows.md) / [三维直接编辑](docs/live-3d-editing.md) |
| 了解实现、校验与恢复机制 | [流程设计](docs/ai-pipeline-design.md) / [测试说明](docs/testing.md) |
| 参与开发、维护资产和文档 | [贡献说明](CONTRIBUTING.md) / [源码与资产](docs/repository.md) |

完整目录见 **[文档中心](docs/README.md)**。项目基于 React、Three.js、FastAPI、LangChain、LangGraph 与 SQLite。

## 反馈与许可

欢迎通过 [Issues](https://github.com/Li-Rui-Zhe/LayoutSculpt/issues) 提问或提出建议；需要私下沟通的安全问题，可使用 [可选私密入口](SECURITY.md)。

任务数据保存在本机；AI 推理会调用所配置的服务，图片和必要上下文可能发送给该服务。分享截图与报告前，请隐去密钥、登录信息和私人数据。

项目使用 [Apache License 2.0](LICENSE)。

<p align="center">
  <a href="https://hub.xerj.org/contributors/Li-Rui-Zhe"><img src="https://hub.xerj.org/contributors/Li-Rui-Zhe/badge.svg" alt="XERJ Corpus Hub contributor" /></a>
</p>

<p align="center"><a href="#preview">返回样板间 ↑</a>　·　<a href="docs/README.md">文档中心</a>　·　<a href="CONTRIBUTING.md">参与改进</a></p>

<p align="center">
  <img src="docs/images/header.svg" alt="LayoutSculpt — 识别户型、设计空间、创作家具" width="100%" />
</p>

<p align="center">
  <strong>从一张户型图开始，也从一个家具灵感开始。</strong><br />
  一个可识别、可编辑、可创作的开源 AI 空间设计工作台。
</p>

<p align="center">
  <a href="https://hub.xerj.org/contributors/Li-Rui-Zhe"><img src="https://hub.xerj.org/contributors/Li-Rui-Zhe/badge.svg" alt="XERJ Corpus Hub contributor" /></a>
</p>

<p align="center">
  <a href="#workflow">户型图转 3D</a> · <a href="#preview">样板间演示</a> · <a href="#interior-images">室内效果图</a> · <a href="#furniture">家具素材</a> · <a href="#quickstart">开始使用</a> · <a href="docs/README.md">文档中心</a> · <a href="CONTRIBUTING.md">参与改进</a> · <a href="SECURITY.md">反馈问题</a>
</p>

---

**LayoutSculpt** 把户型识别、三维编辑、材质搭配和家具创作放进同一个工作台。你可以上传户型，也可以复制示例开始设计；调整好的空间与素材，可保存为独立版本并导出 GLB。

**本机工作台** · **Codex / DeepSeek API 接入** · **普通建模无需 Blender**

<a id="preview"></a><a id="workspace"></a>

## 01 / 先看见，一个完整的家

<p align="center">
  <a href="docs/images/showcase.gif">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/workbench.webp" />
      <img src="docs/images/showcase.gif" alt="真实三维演示：旋转林间光庭，切换日落和夜晚，查看露台与俯视布局" width="100%" />
    </picture>
  </a>
</p>

<p align="center"><sub>林间光庭 · 93.2㎡ · 七个功能分区<br />旋转、切换光照、走近花园露台，再回到俯视布局。</sub></p>

这是一套随项目分发的**原创样板间**。演示录自实际页面。上传户型后，可以将识别结果与原图并排核对。

| 理解空间 | 亲手设计 | 留下成果 |
| :--- | :--- | :--- |
| 户型识别、原图叠加、结构核对 | 平面 / 三维编辑、墙体、门窗与灯具 | GLB、效果图与成果包 |
| 三维 / 俯视、剖切、室内漫游 | 墙地面搭配、家具 DIY、素材复用 | 高清效果图、草稿与阶段恢复 |

<a id="interior-images"></a>

### 从三维取景，生成室内效果图

在三维预览或「看看我家」里选好角度，点击「用此视角出图」，描述想看的光线、材质和生活细节。工作台调用本机 Codex 的 ImageGen，结果保存到「我的效果图」，可以下载或与三维底图并排查看。

[效果图工作室使用指南](docs/interior-image-workspace.md)

<a id="materials"></a>

## 02 / 同一个空间，不同的搭配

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

<a id="furniture"></a>

## 03 / 选一件家具，转过来细看

<p align="center">
  <a href="docs/images/furniture.gif">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/furniture-poster.webp" />
      <img src="docs/images/furniture.gif" alt="素材库三维演示，转动查看木架软包日床、L 形转角工作桌和薄型顶吸烟机" width="100%" />
    </picture>
  </a>
</p>

<p align="center"><sub>日床的木架与厚布垫 · 转角桌的内弧、浅抽与钢架 · 顶吸烟机的罩体</sub></p>

素材库提供 **97 款内置家具、54 个品类、10 个空间分类**。按用途、风格或外廓尺寸筛选，旋转检查结构，再放进方案试摆。日床、转角桌和烟机等模型参考了实物商品图，造型和比例按项目的布局尺寸建模。

[97 款逐项复核 →](docs/furniture-full-review-20261107.md)　[家具选型与单件换款 →](docs/furniture-selection-and-replacement.md)

<a id="diy"></a>

## 04 / 家具，也可以自己造

<p align="center">
  <a href="docs/images/diy.gif">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/diy-poster.webp" />
      <img src="docs/images/diy.gif" alt="真实模板编辑：选择玄关柜、应用浅橡木饰面、旋转查看并撤销" width="100%" />
    </picture>
  </a>
</p>

<p align="center"><sub>模板起步 · 调整饰面 · 旋转检查 · 撤销修改<br />以上为真实的手动模板编辑过程，不调用 AI。</sub></p>

从模板或空白设计开始，也可以描述想法，让 AI 返回可编辑的家具部件。尺寸、位置、形状与材质都能继续调整；保存的素材可以放进不同户型复用。

在 **DIY 设计 → 高斯溅射 DIY**，可导入 SPLAT 或 3DGS PLY，也可上传一圈 8–48 张顺序照片或一段完整环拍视频。拍摄时尽量用纯色背景，保持高度和距离，让家具四周留白。

在项目 Python 环境运行 `python -m pip install -r backend/requirements-gaussian.txt` 可启用 CPU 相机求解。纯色背景优先按颜色提取轮廓。若使用可选的 BiRefNet-general-lite 分割模型，把对应的 ONNX 权重放在数据目录的 `furniture-model/birefnet-lite.onnx`。当颜色轮廓缺失或贴边时，程序才调用模型。照片对齐后，程序结合轮廓与稀疏深度重建形状。缺少重建依赖或照片无法可靠对齐时，浏览器会回退到轮廓重建；未拍到的凹陷、透明件和反光面可能失真。

内置的松木斗柜由 24 张环拍照片重建，原始影像来自 Amazon.com 的 [Amazon Berkeley Objects 数据集](https://amazon-berkeley-objects.s3.amazonaws.com/index.html)（商品 B01MG6BPC6），按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 授权。

环拍作品可以直接保存。若要调整，可填写希望改善的部位，再点「AI 再优化」。工作台把重建指标和反馈交给「AI 接入」里配置的 DeepSeek 或 Codex，由模型选择策略，本机用同一圈素材重新重建。可以在原版和优化版间切换，保存当前预览。保存的环拍作品会在当前浏览器同时保留用于重建的帧。

可以旋转预览、按实物校准高度、保存到当前浏览器，或导出调整后的 SPLAT。PLY 导入保留基础色。选择「保存并加入家具素材库」会另外生成可放入户型的彩色网格。

[家具与素材使用 →](docs/design-workflows.md)　[家具选型与单件换款 →](docs/furniture-selection-and-replacement.md)

<a id="connections"></a>

## 05 / 选好模型，再开始创作

<p align="center">
  <a href="docs/images/ai-connections.gif">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/ai-connections-poster.webp" />
      <img src="docs/images/ai-connections.gif" alt="示例配置演示：查看已保存模型、修改选择、保存并查看 Codex 入口" width="100%" />
    </picture>
  </a>
</p>

<p align="center"><sub>查看已保存来源、模型与密钥状态，明确区分未保存的选择。<br />接入页使用标注为「示例模型」的演示配置，不使用真实凭据、不发起 AI 生成。</sub></p>

选择 **DeepSeek 官方 API**，或复用本机 Codex、准备项目独立环境。户型与参考图识别需要所选模型实际支持图片理解；文字模型可用于无参考图的家具、墙面和地板创作。

[AI 接入与模型选择 →](docs/ai-connections.md)

<a id="workflow"></a>

## 把你的户型带进来

在新建页选用途，上传 PNG、JPEG 或 WebP 户型图（最大 20 MB）。默认自动完成识别、复核和建模。勾选「先看平面图，确认后再生成 3D」时，只在平面转三维前停一次。

| 新建时选择 | 生成后可以做什么 |
| --- | --- |
| **真实漫游** | 打开整屋白模，与原图并排核对，或进入房间环顾。需要写实效果时，再生成单个房间或整屋全景。 |
| **自主 3D 模型** | 打开三维设计，调整布局、家具和材质，保存方案或导出 GLB。 |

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

### 真实漫游里怎样核对原图？

打开「整屋俯视」里的「原图对照」，点「垂直俯视」看墙线和开口，或拖动白模观察空间。下面用仓库自带户型图生成的白模实录，整个操作都在同一块画布里完成。

<p align="center">
  <a href="docs/images/white-model.gif">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/white-model-poster.webp" />
      <img src="docs/images/white-model.gif" alt="打开原始户型与白模对照，切换正上方视角，再旋转模型查看房间" width="100%" />
    </picture>
  </a>
</p>

[漫游操作与写实全景 →](docs/room-tour.md)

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

macOS 需要重新创建 `.venv`；桌面使用体验仍待实机验收。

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

<p align="center"><sub>LayoutSculpt · 从户型识别，到空间设计与素材创作。</sub></p>

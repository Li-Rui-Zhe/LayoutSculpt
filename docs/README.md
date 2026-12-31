[项目首页](../README.zh-CN.md) · [English](README.en.md)

# 文档中心

<sub>LayoutSculpt / DOCUMENTATION</sub>

从上手到深入，按你想完成的事情开始阅读。

先用样板间熟悉三维操作，再上传自己的户型。当前素材库提供 115 款家具和 76 种通用白模。[样板间演示](../README.zh-CN.md#preview) · [白模对照](../README.zh-CN.md#white-model) · [新增家具图集](../assets/furniture/README.md#当前目录)

## 先选一条路线

| 我想…… | 阅读路线 |
| :--- | :--- |
| 先把工作台运行起来 | [开始使用](getting-started.md) → [连接 AI](ai-connections.md) |
| 看白模、核对原图或生成写实全景 | [真实漫游](room-tour.md) → [白模动图](../README.zh-CN.md#white-model) |
| 用照片重建家具并放入户型 | [高斯溅射 DIY](design-workflows.md#高斯溅射-diy) → [动图和模型安装](../README.zh-CN.md#gaussian) |
| 把户型变成可以调整的空间 | [设计工作流](design-workflows.md) → [原图核对](source-evidence-recognition.md) → [三维编辑](live-3d-editing.md) |
| 创作家具、材质和建筑构件 | [素材与家具](design-workflows.md#家具-diy) → [墙地面创作](surface-creation.md) → [建筑构件](balcony-boundaries.md) |
| 理解实现或参与开发 | [生成链路](ai-pipeline-design.md) → [测试方法](testing.md) → [贡献说明](../CONTRIBUTING.zh-CN.md) |

## 使用与设计

| 文档 | 可以解决的问题 |
| :--- | :--- |
| [开始使用](getting-started.md) | Windows / macOS、启动、开发端口、配置与备份 |
| [AI 接入](ai-connections.md) | 连接来源、保存模型、密钥状态、Codex 登录与更新 |
| [设计工作流](design-workflows.md) | 上传、三维初稿、人工调整、素材复用与成果保存 |
| [效果图工作室](interior-image-workspace.md) | 三维取景、本机草稿、生成取消、图片归档与生图能力边界 |
| [全站 UI 统一](ui-design-20261106.md) | 导航、工作台视觉、编辑空间与响应式验收 |
| [原图定位与精细识别](source-evidence-recognition.md) | 精细读图、叠加对照、结构分歧与校对边界 |
| [三维直接编辑](live-3d-editing.md) | 家具、门扇与灯具的变换、热更新及保存 |
| [室内漫游](room-tour.md) | 进入空间、房间热点、站位避让与模型兼容边界 |
| [家具联动、单件 AI 与家庭方案册](design-improvements-20261102.md) | 商品尺寸试摆、我的家具、版本恢复、离线分享与验收记录 |
| [家具选型与单件换款](furniture-selection-and-replacement.md) | 风格、尺寸筛选与家具替换 |
| [尺寸校准与商品试摆](dimension-calibration-20261105.md) | 尺寸来源、双向校准、家具尺寸保护与精度边界 |
| [墙面与地板创作](surface-creation.md) | 配方、手绘、参考图与材质保存 |
| [建筑构件与阳台围护](balcony-boundaries.md) | 门窗、通道、栏板、玻璃与尺寸适配 |
| [阳台高度](balcony-wall-height.md) | 普通墙与栏板高度的区别 |
| [家具资产库](../assets/furniture/README.md) | 115 款家具、目录结构与资产构建 |
| [家具库实物核对](furniture-market-audit-20261107.md) | 国内商品原型、造型缺陷与模型修订 |
| [97 款家具逐项复核](furniture-full-review-20261107.md) | 逐款商品参考、三面检查和结构修订 |

## 实现与维护

| 文档 | 内容 |
| :--- | :--- |
| [生成链路](ai-pipeline-design.md) | AI 与程序分工、几何校验、阶段缓存与恢复 |
| [测试说明](testing.md) | 隔离验证、浏览器检查、真实 AI 与成功率口径 |
| [源码、资产与演示素材](repository.md) | 项目结构、公开范围、GIF 录制与发布 |
| [贡献说明](../CONTRIBUTING.zh-CN.md) | 开发、数据边界、换行和提交 |
| [第三方模型与数据来源](../THIRD_PARTY_MODELS.zh-CN.md) | 模型用途、许可范围与下载文件校验 |
| [安全反馈](../SECURITY.md#中文) | 日常 Issue 与可选的私密联系入口 |

<details>
<summary><strong>专项说明与历史记录</strong></summary>

这里保留当时的版本范围与验证结果，当前使用方式以以上指南为准。

- [常用装修材质](common-finishes.md)
- [户型生成核心链路修复](core-pipeline-fix-2026-10.md)
- [家具 DIY 参考图片](diy-reference-images.md)
- [家具精修与独立墙地面 DIY（3.1）](furniture-and-surface-diy-v3.1.md)
- [晾衣架与电脑素材 v3.2](home-office-assets-v3.2.md)
- [交互与跳转检查](interaction-audit.md)
- [官方家具库 3.0：家庭系列](official-furniture-v3.md)
- [2026-10-26 使用体验与数据保障优化](optimization-20261026.md)
- [2026-11-02 质量回归、三维性能与设计体验优化](optimization-20261102.md)
- [2026-11-03 草稿自动恢复、保存状态与质量验收](reliability-polish-20261103.md)
- [2026-11-05 家具摆放与 DIY 使用优化](placement-diy-polish-20261105.md)
- [2026-11-05 家具建模与实时观感优化](visual-polish-20261105.md)
- [2026-11-06 操作流程优化](usability-20261106.md)
- [2026-11-06 编辑预览衔接与工作流验收](workflow-usability-20261106.md)
- [2026-11-06 生成质量与缺项续作验收](generation-acceptance-20261106.md)
- [2026-11-06 家具、真实材质与生成质量验收](furniture-quality-20261106.md)
- [示例空间与交互体验更新](optimization-20261027.md)
- [全站优化实施与验收记录](optimization-progress.md)
- [生成体验与断点恢复优化（2026-10-26）](progressive-generation-20261026.md)
- [2026-10-26 异常恢复与使用流程优化](recovery-optimization-20261026.md)
- [网站可靠性检查与整改记录](reliability-audit-2026-10.md)

</details>

---

[← 文档中心](README.md) · [返回项目首页](../README.zh-CN.md)

<p align="center"><a href="THIRD_PARTY_MODELS.md">English</a> | <strong>简体中文</strong></p>

# 本地 AI 模型与数据来源

项目代码采用 Apache-2.0。下表分别注明模型、转换文件和数据集的来源。下载脚本在本机获取权重，仓库不随源码分发这些权重。

| 模型与来源 | 用途 | 许可与适用范围 |
| --- | --- | --- |
| [TripoSR](https://github.com/VAST-AI-Research/TripoSR) 与 [Heliosoph 的 ONNX 转换版](https://huggingface.co/Heliosoph/triposr-onnx/tree/0dcd0930a76734c7d21cea67ad04121f58effb83) | 从家具单图提取三平面特征并重建表面，生成预览与入库网格 | [转换版模型卡](https://huggingface.co/Heliosoph/triposr-onnx) 标注 MIT。分发时保留上游版权与许可文本。 |
| [BiRefNet Lite](https://huggingface.co/ZhengPeng7/BiRefNet_lite) 与 [rembg 发布的 ONNX 文件](https://github.com/danielgatis/rembg/releases/tag/v0.0.0) | 单图重建前分离主体与背景 | [上游代码](https://github.com/ZhengPeng7/BiRefNet) 与 Lite 模型卡标注 MIT。使用的文件是 rembg 的 tiny epoch 232 转换件，未确认其独立许可声明。再次分发前请核对具体文件授权。 |
| [LayoutLens v0.2.0](https://github.com/Li-Rui-Zhe/LayoutLens/releases/tag/v0.2.0) | 本地识别墙、窗和门，辅助校对户型图 | [内置推理代码](backend/vendor/layoutlens/README.md) 采用 Apache-2.0。权重由下列 M2-DA 模型微调而来，详见 [训练数据和来源](https://github.com/Li-Rui-Zhe/LayoutLens#credits-and-licenses)。 |
| [OpenBIM FloorPlan AI v1.0.0](https://github.com/Chunling1/OpenBIM-FloorPlan-AI/releases/tag/v1.0.0) | 可选训练基座 `M2_DA_FT_v2_best.pt` | [MIT 声明](backend/vendor/layoutlens/LICENSE-OpenBIM) 涵盖上游源码。未确认权重另有明确的商用或再分发授权。 |

LayoutLens 使用的 [CubiCasa5K](https://doi.org/10.5281/zenodo.2613548) 标注为 CC BY-NC-SA 4.0，整理版 `v1nz/cubicasa5k-yolo` 标注为 CC BY-NC 4.0。计划商用、再训练或再分发时，请分别核对数据集和权重条款，勿仅依据源码许可判断。

## 核对下载文件

- [家具模型安装脚本](scripts/setup_gaussian.py) 固定 TripoSR 转换版本、BiRefNet 文件地址和每个文件的 SHA-256。缓存位于数据目录的 `furniture-model/`。其中 `birefnet-lite.onnx` 是本地文件名。
- [户型识别指南](docs/getting-started.md) 列出 LayoutLens 与训练基座的摘要和安装位置。替换为自定义权重时，请自行核对来源和摘要。
- [家具三维素材](assets/furniture/THIRD_PARTY.md) 另有来源与许可说明。

---

[返回项目首页](README.zh-CN.md)

<p align="center"><strong>English</strong> | <a href="THIRD_PARTY_MODELS.zh-CN.md">简体中文</a></p>

# Local AI models and data sources

LayoutSculpt's source code is licensed under Apache-2.0. The table below lists the sources of the models, converted files, and datasets. Setup scripts download model weights to your computer. The repository does not bundle those weights with the source code.

| Model and source | Use in LayoutSculpt | License and scope |
| --- | --- | --- |
| [TripoSR](https://github.com/VAST-AI-Research/TripoSR) and [Heliosoph's ONNX conversion](https://huggingface.co/Heliosoph/triposr-onnx/tree/0dcd0930a76734c7d21cea67ad04121f58effb83) | Extracts triplane features from a single furniture photo and reconstructs the surface to create meshes for previews and the asset library. | The [ONNX model card](https://huggingface.co/Heliosoph/triposr-onnx) lists the MIT license. Retain the upstream copyright and license text when redistributing the model. |
| [BiRefNet Lite](https://huggingface.co/ZhengPeng7/BiRefNet_lite) and the [ONNX file published by rembg](https://github.com/danielgatis/rembg/releases/tag/v0.0.0) | Separates the subject from the background before single-image reconstruction. | The [upstream code](https://github.com/ZhengPeng7/BiRefNet) and the Lite model card list the MIT license. LayoutSculpt uses rembg's conversion of the tiny model at epoch 232. We have not confirmed a separate license for that file. Check its terms before redistributing it. |
| [LayoutLens v0.2.0](https://github.com/Li-Rui-Zhe/LayoutLens/releases/tag/v0.2.0) | Detects walls, windows, and doors locally to help review floor plans. | The [bundled inference code](backend/vendor/layoutlens/README.md) is licensed under Apache-2.0. The weights were fine-tuned from the M2-DA model below. See [training data and sources](https://github.com/Li-Rui-Zhe/LayoutLens#credits-and-licenses). |
| [OpenBIM FloorPlan AI v1.0.0](https://github.com/Chunling1/OpenBIM-FloorPlan-AI/releases/tag/v1.0.0) | Provides the optional base checkpoint `M2_DA_FT_v2_best.pt` for training. | The [MIT license](backend/vendor/layoutlens/LICENSE-OpenBIM) covers the upstream source code. We have not confirmed explicit permission for commercial use or redistribution of the weights. |

LayoutLens uses [CubiCasa5K](https://doi.org/10.5281/zenodo.2613548), listed under CC BY-NC-SA 4.0. The repackaged dataset `v1nz/cubicasa5k-yolo` lists CC BY-NC 4.0. Before commercial use, further training, or redistribution, check the terms for each dataset and the model weights separately from the source code license.

## Verify downloaded files

- The [furniture model setup script](scripts/setup_gaussian.py) pins the TripoSR conversion revision, the BiRefNet download URL, and the SHA-256 checksum for each file. It caches the files in `furniture-model/` under the data directory. The local filename for BiRefNet is `birefnet-lite.onnx`.
- The [floor plan recognition guide (in Chinese)](docs/getting-started.md) lists checksums and installation paths for LayoutLens and the base checkpoint. If you use custom weights, verify their source and checksum.
- See [3D furniture assets](assets/furniture/THIRD_PARTY.md) for their sources and licenses.

---

[Back to the project](README.md)

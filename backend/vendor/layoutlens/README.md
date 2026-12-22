# LayoutLens 离线运行代码

四个 Python 文件取自 [LayoutLens 固定版本](https://github.com/Li-Rui-Zhe/LayoutLens/tree/d78d274e3e781c622dfa3a6fef31cb0b0b2310e6/layoutlens)，代码使用 [Apache License 2.0](../../../LICENSE)。保留了 [OpenBIM 源码许可](LICENSE-OpenBIM)。权重与数据来源见 [LayoutLens 说明](https://github.com/Li-Rui-Zhe/LayoutLens/blob/d78d274e3e781c622dfa3a6fef31cb0b0b2310e6/README.zh-CN.md#来源与许可)。

推理、训练与导出算法在 LayoutLens 维护。更新时在 LayoutSculpt 根目录执行以下命令，同时更新来源链接、安装器中的版本与文件校验值，并复核第三方声明。

```sh
git -C ../LayoutLens archive d78d274e3e781c622dfa3a6fef31cb0b0b2310e6 layoutlens/__init__.py layoutlens/inference.py layoutlens/train.py layoutlens/export.py | tar -x -C backend/vendor
```

运行 `python -m pytest backend/tests/test_floorplan_evidence.py backend/tests/test_layoutlens_install.py`，再用实际权重检查清晰图和模糊图的分割与门窗位置。安装和离线使用见[入门指南](../../../docs/getting-started.md#本地墙体门窗识别可选)。

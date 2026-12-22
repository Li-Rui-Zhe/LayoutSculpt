# LayoutLens 离线运行代码

来源为 [LayoutLens 的固定版本](https://github.com/Li-Rui-Zhe/LayoutLens/tree/0da1ae906622f6371eaf46c75a4d58f34af0e130/layoutlens)，使用 [Apache License 2.0](../../../LICENSE)。本目录的四个 Python 文件直接取自该提交，模型权重由用户单独准备。

识别、训练和导出算法在 LayoutLens 维护。更新时在 LayoutSculpt 根目录执行下列命令，把版本号换成已验证的提交，并更新上方来源链接。

```sh
git -C ../LayoutLens archive 0da1ae906622f6371eaf46c75a4d58f34af0e130 layoutlens/__init__.py layoutlens/inference.py layoutlens/train.py layoutlens/export.py | tar -x -C backend/vendor
```

检查两种权重的分割输出和门窗位置，再运行 `python -m pytest backend/tests/test_floorplan_evidence.py`。工作台通过独立 Python 进程运行推理，日常启动无需访问另一个仓库。

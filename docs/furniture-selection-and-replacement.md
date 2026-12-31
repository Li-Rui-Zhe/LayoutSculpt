[项目首页](../README.md) / [文档中心](README.md)

# 家具风格与单件换款

<sub>LayoutSculpt / 使用指南</sub>

<details>
<summary>本页导航</summary>

- [用户操作](#用户操作)
- [AI 如何选择](#ai-如何选择)
- [保存与兼容](#保存与兼容)
- [验证](#验证)

</details>

当前内置库提供 115 款家具。可按风格和尺寸筛选，或直接点名「温莎椅」「折叠餐桌」「水槽柜」。选中方案里的一件家具，就能预览其他款式放在原位置的效果。

## 用户操作

- 在人工设计中选择一件家具，点击“更换款式”。按风格筛选同品类，查看三维模型及原位置检查结果，再确认替换。
- 新款使用原始尺寸。原家具的位置、朝向、房间、离地高度、对象标识及分组保留；其他家具保留。
- 越界、与家具或门口通道重叠、淋浴入口受阻、安装需要移位等情况会阻止确认。锁定家具需先解锁。取消不修改草稿，确认计入一条撤销记录。
- 导入和 DIY 素材详情中，“允许 AI 自动使用此素材”默认关闭；关闭后仍可手动放置。开关与素材归档状态同步保存到现有素材偏好草稿。

## AI 如何选择

`LibraryService.catalog(for_ai=True)` 排除已归档、不可放置和未启用的个人素材。程序按素材编号去重，使用家具建模的尺寸范围检查候选。整屋初排把全部可用款式交给规划模型。房间分类用于浏览，风格用于搭配，两者都不会限制选款。比如卧室需要立式空调时，模型也能选到归在客厅下的款式。

规划模型在同一次请求中读取用户原话、户型和精简目录。内置款式的英文名与素材库共用 [furniture.en.json](../shared/furniture.en.json)，个人素材沿用用户命名。程序按 `asset_id` 和 `kind` 校验选款，检查边界、安装条件与通行，再读取真实模型构建。任务目录下的 `furnishing-candidates.json` 记录初排候选和数量。

局部补放只提供缺项允许的类型，单件调整提供该类型的所有可用款式。一个模型可适配多个风格，适配关系见 [style-presets.json](../assets/furniture/style-presets.json)。

## 保存与兼容

GLB 放置仍通过不可变 `snapshot:` 副本保存。换款优先按快照记录的 `catalog_kind` 或 `source_asset_id` 查找当前品类，旧方案可以使用已保存的 `asset_family` 或家具类型。白模按 `white_template`、`use_id`、房间类型和安装面筛选。改名后仍按原用途匹配。保存、预览、撤销和成果包沿用现有流程，换款不重新识别户型。

内置 GLB 按整件替换。需要分别调整木框、坐垫等部件的材质时，可从 [家具 DIY](design-workflows.md#家具-diy) 模板开始。

## 验证

```powershell
.\.venv\Scripts\python.exe -m pytest backend/tests/test_asset_selection.py backend/tests/test_library.py -q
node --test frontend/tests/furniture-replacement.test.js frontend/tests/catalog-filters.test.js
pnpm build
node scripts/review/verify_furniture_replacement.mjs
```

浏览器脚本使用独立端口和 `data/visual-review/furniture-replacement` 下的独立数据库，固定 AI 响应并构建真实 GLB，不调用在线 AI、不改用户任务。

---

[← 文档中心](README.md) · [返回项目首页](../README.md)

"""面向 AI 的阶段输入；内部设计数据与保存格式保持完整。"""

from .ai_contracts import LayoutExtraction, LayoutReviewPatch, pack_layout
from .recognition_contract import (
    RecognitionContract,
    RecognitionExtraction,
    RecognitionRoom,
)
from .report_labels import builtin_name, furniture_name
from .schemas import Furniture
from .white_furniture import WHITE_FURNITURE, planning_uses, uses_white_templates


def _catalog_name(asset):
    if asset and asset.get("source") == "builtin":
        return builtin_name(asset.get("catalog_kind"), "en")


def furniture_input(item, *, assets=None, **dump_options):
    """Resolve a pending catalog selection or a saved snapshot before sending it to AI."""
    data = item.model_dump(**dump_options)
    if item.auto_name:
        asset = assets.get(item.asset_id) if assets else None
        source = item.model_dump() if "include" in dump_options else data
        data["name"] = _catalog_name(asset) or furniture_name(source, "en")
    return data


def review_schema():
    schema = LayoutReviewPatch.model_json_schema()
    schema["$defs"]["RoomWire"] = RecognitionRoom.model_json_schema()
    return schema


def recognition_request(output_type, payload):
    if output_type is RecognitionExtraction:
        return RecognitionContract.model_json_schema(), payload
    if output_type is LayoutReviewPatch:
        return review_schema(), {
            **payload,
            "review_rule": (
                "Verify observations against the plan before editing. wall_projection measures "
                "distance in meters along a candidate wall from its start. For a missing or "
                "out-of-range projection, check the wall and both jambs. Never clip an opening, "
                "span walls or overlap another opening. If uncertain, keep the geometry and add warnings."
            ),
        }
    return output_type.model_json_schema(), payload


def layout_input(layout):
    # 只省略契约已有的默认值；不截断坐标、不删墙、不改用户设置。
    return LayoutExtraction.model_validate(pack_layout(layout)).model_dump(
        exclude_defaults=True
    )


def furnishing_schema(output_type, *, library, surface_catalog=None, creation_mode=None, needed=None):
    schema = output_type.model_json_schema()
    furniture = schema["$defs"]["Furniture"]
    omitted = Furniture.editor_fields()
    schema["$defs"].pop("FurnitureSizeReference", None)
    schema["$defs"].pop("PanoramaAsset", None)
    if library:
        # 目录中的 DIY 通过 asset_id 选择，后端加载原始部件，无需 AI 重写。
        omitted.update({"diy", "white_template"})
        furniture["properties"]["kind"]["enum"].remove("custom")
        schema["$defs"].pop("DiyDesign", None)
        schema["$defs"].pop("DiyPart", None)
    elif not uses_white_templates(library=library, creation_mode=creation_mode):
        # 自主设计也能选择基础几何，此时保留其原有的风格模型。
        omitted.update({"white_template", "asset_id"})
        furniture["properties"]["kind"]["enum"].remove("model")
    else:
        omitted.add("asset_id")
        templates = [
            key for key, item in WHITE_FURNITURE.items() if not needed or item["kind"] in needed
        ]
        furniture["properties"]["white_template"] = {
            "anyOf": [{"type": "string", "enum": templates}, {"type": "null"}]
        }
    # 素材库的用途由选中的资产确定，避免模型重复指定产生冲突。
    uses = {} if library else planning_uses(needed)
    if uses:
        furniture["properties"]["use_id"] = {
            "anyOf": [{"type": "string", "enum": list(uses)}, {"type": "null"}]
        }
    else:
        omitted.add("use_id")
    if needed:
        kinds = furniture["properties"]["kind"]
        kinds["enum"] = [kind for kind in kinds["enum"] if kind in needed]
    for key in omitted:
        furniture["properties"].pop(key, None)
    furniture["required"] = [
        key for key in furniture.get("required", []) if key not in omitted
    ]
    if surface_catalog:
        for field, category in (
            ("wall_material", "walls"),
            ("floor_material", "floor"),
        ):
            if field in schema["properties"]:
                # 本次可选编号就是完整取值范围；避免让服务推导同类型 anyOf + 正则分支。
                identifiers = list(
                    dict.fromkeys(item["id"] for item in surface_catalog[category])
                )
                if not identifiers:
                    raise ValueError("No wall or floor finishes available for this design")
                schema["properties"][field] = {"type": "string", "enum": identifiers}
    return schema


def asset_input(items):
    # 房间分类用于素材库检索。规划只需款式、尺寸与安装条件。
    keys = (
        "asset_id",
        "name",
        "kind",
        "dimensions",
        "variant",
        "style",
        "styles",
        "quality_tier",
    )
    assets = []
    for item in items:
        asset = {key: item[key] for key in keys if item.get(key) is not None}
        if label := _catalog_name(item):
            asset["name"] = label
        if item.get("placement_surface") and item["placement_surface"] != "floor":
            asset["placement_surface"] = item["placement_surface"]
        if item.get("default_elevation"):
            asset["default_elevation"] = item["default_elevation"]
        assets.append(asset)
    return assets

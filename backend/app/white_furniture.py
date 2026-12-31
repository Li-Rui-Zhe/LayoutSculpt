"""白模规划与浏览器共用的参数化家具目录。"""

import json
from pathlib import Path

WHITE_FURNITURE = json.loads(
    (
        Path(__file__).resolve().parents[2] / "assets/white-model/furniture.json"
    ).read_text(encoding="utf-8")
)


TEMPLATE_BY_ASSET = {
    kind: key for key, entry in WHITE_FURNITURE.items() for kind in entry["catalog"]
}


FURNITURE_USES = {
    use_id: label
    for entry in WHITE_FURNITURE.values()
    for use_id, label in entry.get("uses", {}).items()
}


def furniture_template(item, assets=None):
    """优先使用实际快照，规划中的素材按本次可用目录解析。"""
    if item.asset_id:
        source = item.panorama_asset
        if source and source.snapshot == item.asset_id:
            return TEMPLATE_BY_ASSET.get(source.catalog_kind)
        if assets and item.asset_id in assets:
            return TEMPLATE_BY_ASSET.get(assets[item.asset_id].get("catalog_kind"))
    return item.white_template or TEMPLATE_BY_ASSET.get(item.use_id)


def planning_uses(needed=None):
    return {
        use_id: [template, FURNITURE_USES[use_id]["en"]]
        for use_id, template in TEMPLATE_BY_ASSET.items()
        if use_id in FURNITURE_USES
        and (not needed or WHITE_FURNITURE[template]["kind"] in needed)
    }


def uses_white_templates(*, library, creation_mode):
    return not library and creation_mode == "roam"


def white_template_input(needed=None):
    """按用途分组，避免把精细素材、缩略图和重复字段放进规划请求。"""
    groups = {}
    for key, entry in WHITE_FURNITURE.items():
        if needed and entry["kind"] not in needed:
            continue
        dimensions = [round(value, 3) for value in entry["size"]]
        spec = [entry["label"]["en"], *dimensions]
        if "placement_surface" in entry:
            spec.extend([entry["placement_surface"], entry["default_elevation"]])
        groups.setdefault(entry["kind"], {})[key] = spec
    return groups

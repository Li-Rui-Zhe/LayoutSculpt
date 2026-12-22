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


def uses_white_templates(*, library, creation_mode):
    """Legacy basic plans are white models unless created for 3D editing."""
    return not library and creation_mode != "model"


def white_template_input(needed=None):
    """按用途分组，避免把精细素材、缩略图和重复字段放进规划请求。"""
    groups = {}
    for key, entry in WHITE_FURNITURE.items():
        if needed and entry["kind"] not in needed:
            continue
        dimensions = [round(value, 3) for value in entry["size"]]
        spec = [entry["label"], *dimensions]
        if "placement_surface" in entry:
            spec.extend([entry["placement_surface"], entry["default_elevation"]])
        groups.setdefault(entry["kind"], {})[key] = spec
    return groups

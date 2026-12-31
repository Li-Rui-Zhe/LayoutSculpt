"""检查素材能否用于建模，房间用途和用户偏好由规划模型判断。"""

import json
from pathlib import Path

from pydantic import TypeAdapter, ValidationError

from .schemas import FurnitureHeight, FurnitureSpan

ROOT = Path(__file__).resolve().parents[2]
PRESETS = json.loads((ROOT / "assets/furniture/style-presets.json").read_text(encoding="utf-8"))
_SIZE = TypeAdapter(tuple[FurnitureSpan, FurnitureSpan, FurnitureHeight])


def asset_styles(item):
    explicit = item.get("styles")
    if isinstance(explicit, list):
        known = [s for s in explicit if s in PRESETS["styles"]]
        if known:
            return list(dict.fromkeys(known))
    key = item.get("catalog_kind")
    if key in PRESETS["model_styles"]:
        return PRESETS["model_styles"][key]
    family = item.get("family")
    if family in PRESETS["shared_families"]:
        return list(PRESETS["styles"])
    style = item.get("style")
    return [key for key, compatible in PRESETS["styles"].items() if style in compatible]


def select_candidates(items):
    """仅按素材自身的有效性去重和排序，保持规划输入与用户语言无关。"""
    selected = {}
    for item in items:
        identity = item.get("asset_id") or item.get("kind")
        if not identity or identity in selected or item.get("archived"):
            continue
        size = item.get("dimensions")
        if not isinstance(size, (list, tuple)):
            continue
        try:
            _SIZE.validate_python(tuple(size), strict=True)
        except ValidationError:
            continue
        selected[identity] = {**item, "styles": asset_styles(item)}
    return [selected[key] for key in sorted(selected)]

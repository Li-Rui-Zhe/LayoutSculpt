"""米制家具与净空约束，和编辑器共用同一份数值。"""

import json
from pathlib import Path

RULES = json.loads(
    (Path(__file__).resolve().parents[3] / "shared/space-rules.json").read_text(
        encoding="utf-8"
    )
)


def bed_minimum(item):
    sizes = RULES["bedMinimum"]
    return sizes.get(item.use_id or item.white_template, sizes["default"])

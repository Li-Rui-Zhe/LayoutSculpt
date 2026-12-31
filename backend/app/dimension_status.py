"""尺寸依据展示；用户记录不等于系统验证现场尺寸。"""

import math

from .report_labels import REPORT_LABELS


def dimension_label(data, lang="zh"):
    labels = REPORT_LABELS[lang]
    basis = data.get("dimension_basis") or {}
    anchors = basis.get("anchors") or []
    if basis.get("source") == "user_reference" and anchors:
        walls = {w["id"]: w for w in data.get("walls", [])}
        for anchor in anchors:
            wall = walls.get(anchor["wall_id"])
            if (
                not wall
                or abs(
                    math.hypot(
                        wall["end"]["x"] - wall["start"]["x"],
                        wall["end"]["y"] - wall["start"]["y"],
                    )
                    / anchor["meters"]
                    - 1
                )
                > 0.02
            ):
                return labels["recalibrate"]
        measured = all(a["source"] == "measured" for a in anchors)
        return labels["measured" if measured else "fromPlan"]
    if basis.get("source") == "image_dimensions":
        return labels["inconsistent" if basis.get("inconsistent") else "fromImage"]
    if basis.get("source") == "estimated":
        return labels["estimated"]
    return labels["unknown"]


def furniture_size_label(item, lang="zh"):
    labels = REPORT_LABELS[lang]
    ref = item.get("size_reference")
    if not ref:
        return labels["model"]
    if any(abs(item[k] - ref[k]) > 0.00001 for k in ("width", "depth", "height")):
        return labels["resized"]
    return labels["userSize" if ref["source"] == "measured" else "product"]

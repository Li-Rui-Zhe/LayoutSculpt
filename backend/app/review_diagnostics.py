"""Bounded diagnostics shared by local and hosted structure reviewers."""

import math

from pydantic import ValidationError

from .structured_ai import InvalidAIResult

# Only these controlled messages enter job metrics. Never store a provider's
# response, exception text, user labels or a proposed wall ID in a diagnostic.
_RULES = (
    ("未说明局部外轮廓分歧", "outline_unresolved", "核对局部斜边与凹凸处。证据明确时联动修正外轮廓、墙体和房间，否则在 warnings 写明无法确认的位置与原因。"),
    ("结构版本不匹配", "revision_mismatch", "原样复制输入的 base_revision。"),
    ("复核必须覆盖", "checks_incomplete", "checks 必须包含约定的六个不同检查项。"),
    ("门窗超出墙体高度", "opening_height", "门窗底高加高度不得超过墙高。"),
    (
        "门窗超出墙体",
        "opening_out_of_bounds",
        "沿墙起点计算 offset，offset 加宽度不得超过墙长。",
    ),
    ("开口相互重叠", "opening_overlap", "同墙开口不得重叠，替换时保留其他有效开口。"),
    (
        "开口修改引用",
        "opening_reference",
        "每面墙仅提交一次开口列表，并核对墙体编号及依据。",
    ),
    ("开口替换值", "opening_reference", "开口的 wall_id 必须与目标墙一致。"),
    ("门窗引用不存在", "opening_reference", "门窗必须关联现有墙段。"),
    ("玻璃栏板不能安装", "opening_reference", "玻璃栏板不得挂接门窗。"),
    ("修改重复或缺少", "change_invalid", "一个对象只能修改一次，修改必须附原图依据。"),
    ("修改对象 ID", "change_invalid", "目标编号和替换对象的编号必须一致。"),
    ("ID 不存在", "change_invalid", "修改或删除只能引用已有的对象编号。"),
    ("ID 已存在", "change_invalid", "新增对象不能复用已有编号。"),
    ("多边形", "polygon_invalid", "检查重复顶点、自交及面积，不能破坏房间边界。"),
    ("房间超出外轮廓", "room_outside", "房间边界不得越出户型轮廓。"),
    ("与其他房间地面重叠", "room_overlap", "相邻房间的净空区域不能重叠。"),
    ("中心线超出户型轮廓", "wall_outside", "墙体中心线必须在户型轮廓内。"),
    ("重复线段", "wall_overlap", "相邻房间共享的墙体仅保留一次。"),
    ("重叠线段", "wall_overlap", "墙体中心线不能重叠。"),
    ("范围以外", "repair_out_of_scope", "仅修改指定裁图内的对象，保留其他区域。"),
    ("局部修正影响了", "repair_out_of_scope", "保留疑点外的房间和洞口。"),
    ("超出原图疑点范围", "repair_out_of_scope", "仅修复疑点范围内的墙线。"),
    ("失去通行路径", "access_blocked", "保留原有通道，不能封闭已连通的房间。"),
    (
        "引入了新的原图分歧",
        "new_conflict",
        "撤回造成新分歧的修改，仅修正有明确依据的部分。",
    ),
    ("没有证据表明疑点减少", "no_improvement", "局部修正未减少疑点。"),
    ("没有消除已定位", "no_improvement", "原图分歧未减少。"),
    ("疑点位置仍有墙线缺失", "no_improvement", "指定位置仍缺少墙线。"),
    ("未提交可验证", "no_improvement", "未提供可验证的局部修正。"),
    ("未能确认漏墙", "insufficient_evidence", "无法确认漏墙。"),
)


def review_issue(error, payload):
    if isinstance(error, InvalidAIResult):
        issue = {"code": "schema_invalid", "hint": "按约定字段返回单个完整 JSON 对象。"}
        if error.fields:
            issue["fields"] = error.fields
        return issue
    if isinstance(error, ValidationError):
        detail = error.errors(
            include_input=False, include_context=False, include_url=False
        )[0]
        if detail["loc"] == ("warnings",) and detail["type"] == "too_long":
            remaining = max(0, 30 - len(payload["layout"].get("warnings", [])))
            return {
                "code": "warnings_overflow",
                "hint": f"仅新增至多 {remaining} 条不重复的疑点。",
            }
        message = detail["msg"]
    else:
        message = str(error)
    for fragment, code, hint in _RULES:
        if fragment not in message:
            continue
        issue = {"code": code, "hint": hint}
        if code.startswith("opening_"):
            for index, wall in enumerate(payload["layout"]["walls"]):
                if message.removeprefix("Value error, ").startswith(wall["id"] + " "):
                    issue.update(
                        wall_index=index,
                        length_m=round(math.dist(wall["a"], wall["b"]), 4),
                    )
                    break
        return issue
    return {"code": "structure_invalid", "hint": "结构补丁未通过校验，已保留原结构。"}


def repair_instruction(issue, error):
    hint = issue["hint"]
    if "wall_index" in issue:
        hint += (
            f" 输入 layout.walls[{issue['wall_index']}] 原墙长 {issue['length_m']} 米。"
        )
    if isinstance(error, InvalidAIResult):
        # parse_structured only reports field paths and validation types.
        hint += str(error)[:500]
    return (
        f"\n上次复核未通过校验。{hint} 请重新提交完整补丁，只修正有证据的部分。"
        "证据不足时保留原结构，rooms、walls、openings 为空数组，outline 和 scale_note 为 null，"
        "把疑点写入 warnings。"
    )

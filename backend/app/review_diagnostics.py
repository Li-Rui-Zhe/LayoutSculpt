"""Bounded diagnostics shared by local and hosted structure reviewers."""

import json
import math
from pathlib import Path

from pydantic import ValidationError

from .public_errors import diagnostic_language
from .structured_ai import InvalidAIResult

REVIEW_HINTS = json.loads(
    (Path(__file__).resolve().parents[2] / "shared/review-diagnostics.json").read_text(encoding="utf-8")
)

# Reasons with distinct feedback can share one retry policy and metrics code.
_CATEGORIES = {
    "opening_change_invalid": "opening_reference",
    "opening_wall_mismatch": "opening_reference",
    "opening_wall_missing": "opening_reference",
    "opening_on_glass_railing": "opening_reference",
    "change_id_mismatch": "change_invalid",
    "change_id_missing": "change_invalid",
    "change_id_taken": "change_invalid",
    "wall_duplicate": "wall_overlap",
    "repair_unrelated_change": "repair_out_of_scope",
    "repair_wall_out_of_scope": "repair_out_of_scope",
    "source_conflict_unresolved": "no_improvement",
    "missing_wall_unresolved": "no_improvement",
    "no_verifiable_repair": "no_improvement",
}


class StructureError(ValueError):
    """Carry a stable review reason through both direct checks and Pydantic."""

    def __init__(
        self, reason: str, message: str, *, wall_id: str | None = None, summary: str | None = None
    ):
        super().__init__(message)
        self.reason = reason
        self.wall_id = wall_id
        self.summary = summary or message


def _diagnostic(reason, **params):
    # Keep raw errors, proposed IDs and labels out of persisted metrics.
    hint = REVIEW_HINTS[reason][diagnostic_language.get()]
    if "remaining" in params:
        hint = hint.replace("{{count}}", str(params["remaining"]))
    return {"code": _CATEGORIES.get(reason, reason), "reason": reason, "hint": hint, **params}


def review_issue(error, payload):
    if isinstance(error, InvalidAIResult):
        issue = _diagnostic("schema_invalid")
        if error.fields:
            issue["fields"] = error.fields
        return issue
    if isinstance(error, ValidationError):
        detail = error.errors(include_input=False, include_url=False)[0]
        if detail["loc"] == ("warnings",) and detail["type"] == "too_long":
            limit = detail["ctx"]["max_length"]
            remaining = max(0, limit - len(payload["layout"].get("warnings", [])))
            return _diagnostic("warnings_overflow", remaining=remaining)
        # Pydantic preserves the original ValueError in ctx. Only read the typed cause.
        error = detail.get("ctx", {}).get("error")
    if not isinstance(error, StructureError) or error.reason not in REVIEW_HINTS:
        return _diagnostic("structure_invalid")
    issue = _diagnostic(error.reason)
    if error.wall_id is not None:
        for index, wall in enumerate(payload["layout"]["walls"]):
            if wall["id"] == error.wall_id:
                issue.update(
                    wall_index=index,
                    length_m=round(math.dist(wall["a"], wall["b"]), 4),
                )
                if error.reason == "opening_height":
                    issue["height_m"] = wall["h"]
                break
    return issue


def repair_instruction(issue):
    hint = f"The previous patch failed validation ({issue['code']})."
    hint += " " + REVIEW_HINTS[issue["reason"]]["en"].replace("{{count}}", str(issue.get("remaining", "")))
    if "height_m" in issue:
        hint += (
            f" Original height of layout.walls[{issue['wall_index']}]: {issue['height_m']} m."
        )
    elif "wall_index" in issue:
        hint += (
            f" Original length of layout.walls[{issue['wall_index']}]: {issue['length_m']} m."
        )
    if issue.get("fields"):
        hint += f" Check schema fields: {', '.join(issue['fields'])}."
    return (
        f"\n{hint} Return a complete patch limited to evidence-based changes. "
        "If uncertain, preserve the structure with rooms=[], walls=[], openings=[], "
        "outline=null and scale_note=null. Record remaining doubts in warnings."
    )

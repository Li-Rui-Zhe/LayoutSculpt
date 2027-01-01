"""Preserve typed recognition candidates for an explicit user decision."""

import copy
import json

from pydantic import ValidationError
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import nearest_points

from .ai_contracts import (
    LayoutExtraction,
    point_dict,
    room_dict,
    wall_dict,
)
from .consistency import source_hash, structure_hash
from .data_schema import SCHEMA_VERSION
from .project_ids import normalize_generated_ids
from .public_errors import diagnostic, diagnostic_list, public_message
from .review_diagnostics import StructureError
from .schemas import Layout


class RecognitionCheckpoint(Exception):
    def __init__(self, candidate, attempts, trace):
        super().__init__("Recognition requires a user decision")
        self.candidate, self.attempts, self.trace = candidate, attempts, trace


def validation_summary(error):
    if isinstance(error, ValidationError):
        messages = []
        for item in error.errors(include_input=False, include_url=False)[:5]:
            cause = item.get("ctx", {}).get("error")
            text = cause.summary if isinstance(cause, StructureError) else cause
            messages.append(public_message(text, diagnostic("recognition_incomplete")))
        return messages
    text = error.summary if isinstance(error, StructureError) else error
    return [public_message(text, diagnostic("recognition_invalid"))]


def save_candidate(workspace, digest, wire, attempts):
    record = {"source_sha256": digest, "candidate": wire, "attempts": attempts}
    target = workspace / "recognition-candidate.json"
    temporary = target.with_suffix(".tmp")
    temporary.write_text(json.dumps(record, ensure_ascii=False), encoding="utf-8")
    temporary.replace(target)


def saved_candidate(workspace):
    record = json.loads((workspace / "recognition-candidate.json").read_text(encoding="utf-8"))
    if not isinstance(record, dict) or source_hash(workspace / "source.png") != record["source_sha256"]:
        raise ValueError("source changed after recognition")
    wire = record["candidate"]
    attempts = record["attempts"]
    if not isinstance(attempts, list) or not attempts:
        raise ValueError("missing validation results")
    for number, attempt in enumerate(attempts, 1):
        if not isinstance(attempt, dict) or attempt.get("attempt") != number:
            raise ValueError("invalid attempt number")
        issues = attempt.get("issues")
        if not isinstance(issues, list) or not all(isinstance(issue, str) for issue in issues):
            raise ValueError("invalid recognition diagnostics")
    if not isinstance(wire, dict):
        raise TypeError("no usable candidate")
    check = wire.get("input_check")
    if check is not None and (not isinstance(check, dict) or check.get("status") == "rejected"):
        raise ValueError("no usable candidate")
    LayoutExtraction.model_validate({k: v for k, v in wire.items() if k != "input_check"})
    return attempts, wire


def has_saved_candidate(workspace):
    try:
        saved_candidate(workspace)
        return True
    except (OSError, ValueError, TypeError, KeyError):
        return False


def checkpoint_candidate(wire, attempts):
    # Wire validation retains finite coordinates and typed, bounded components.
    # No invalid candidate is used by the model builder without Layout validation.
    wire = LayoutExtraction.model_validate({k: v for k, v in wire.items() if k != "input_check"})
    # The editor, adjustment notes and final layout must refer to the same objects.
    normalize_generated_ids(wire)
    original = wire.model_dump()
    original.update(outline=[point_dict(p) for p in wire.outline],
                    rooms=[room_dict(r) for r in wire.rooms],
                    walls=[wall_dict(w) for w in wire.walls])
    candidate = copy.deepcopy(original)
    adjustments = []
    boundary = Polygon([(p["x"], p["y"]) for p in candidate["outline"]])
    if boundary.is_valid and boundary.area >= 2:
        for wall in candidate["walls"]:
            prior = copy.deepcopy(wall)
            start_adjustments = len(adjustments)
            for end in ("start", "end"):
                point = Point(wall[end]["x"], wall[end]["y"])
                distance = point.distance(boundary)
                # Only propose tiny endpoint corrections, never invent walls or
                # change room polygons. All proposals are disclosed before consent.
                if 1e-6 < distance <= min(0.15, wall["thickness"] / 2) + 1e-6:
                    snapped = nearest_points(boundary, point)[0]
                    wall[end] = {"x": snapped.x, "y": snapped.y}
                    adjustments.append(diagnostic(
                        "checkpoint_wall_snap", wall=wall["id"], distance=f"{distance * 100:.1f}"
                    ))
            line = LineString([(wall[e]["x"], wall[e]["y"]) for e in ("start", "end")])
            if not boundary.buffer(1e-6).covers(line):
                # A parallel wall can lie just outside a concave corner even
                # when one endpoint is inside. Propose a bounded translation,
                # preserving the straight wall, its length and opening offsets.
                wall.update(prior)
                del adjustments[start_adjustments:]
                for end in ("start", "end"):
                    p = Point(prior[end]["x"], prior[end]["y"])
                    distance = p.distance(boundary)
                    if not 1e-6 < distance <= min(0.15, wall["thickness"] / 2) + 1e-6:
                        continue
                    snapped = nearest_points(boundary, p)[0]
                    dx, dy = snapped.x - p.x, snapped.y - p.y
                    moved = {e: {"x": prior[e]["x"] + dx, "y": prior[e]["y"] + dy} for e in ("start", "end")}
                    line = LineString([(moved[e]["x"], moved[e]["y"]) for e in ("start", "end")])
                    if boundary.buffer(1e-6).covers(line):
                        wall.update(moved)
                        adjustments.append(diagnostic(
                            "checkpoint_wall_offset", wall=wall["id"], distance=f"{distance * 100:.1f}"
                        ))
                        break
    try:
        layout = Layout.model_validate(candidate)
        if not layout.rooms or not layout.walls:
            raise ValueError(diagnostic("checkpoint_layout_missing"))
        candidate = layout.model_dump()
        blocking = []
    except (ValueError, ValidationError):
        # Do not show partially applied corrections when they cannot make the
        # candidate buildable. Let the user edit the original candidate instead.
        candidate, adjustments = original, []
        try:
            Layout.model_validate(original)
            blocking = [diagnostic("checkpoint_layout_missing")]
        except (ValueError, ValidationError) as original_error:
            blocking = validation_summary(original_error)
    return candidate, {
        "attempts": attempts, "can_continue": not blocking,
        **diagnostic_list("blocking_issues", blocking),
        **diagnostic_list("adjustments", adjustments),
        "message": diagnostic("checkpoint_review", attempts=len(attempts)),
    }


def save_checkpoint(state, workspace, pipeline_metrics):
    layout = state["layout"]
    document = {**layout, "schema_version": SCHEMA_VERSION, "furniture": [], "furniture_notes": []}
    (workspace / "structure.json").write_text(json.dumps(document, ensure_ascii=False), encoding="utf-8")
    (workspace / "review-seed.json").write_text(json.dumps({**state, "schema_version": SCHEMA_VERSION, "awaiting_review": False}, ensure_ascii=False), encoding="utf-8")
    area = Polygon([(p["x"], p["y"]) for p in layout["outline"]]).area
    return {"awaiting_review": True, "result": {
        "title": layout["title"], "area": round(area, 1), "room_count": len(layout["rooms"]),
        "scale_note": layout["scale_note"], **diagnostic_list("warnings", layout["warnings"]),
        "revision": structure_hash(layout), "recognition_review": state["recognition_review"],
        **({"source_alignment_url": f"/api/jobs/{state['job_id']}/artifacts/source-alignment.json"} if state.get("source_alignment") else {}),
        "pipeline_metrics": pipeline_metrics,
        "layout_url": f"/api/jobs/{state['job_id']}/artifacts/structure.json",
    }}

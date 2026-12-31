"""Image-space evidence, deterministic calibration and source comparisons.

Evidence comes from independent image reads. Agreement is a comparison of
model observations, never a claim that the original image has been verified.
"""

import copy
import json
import math
from statistics import median
from typing import Annotated, Literal

import numpy as np
from PIL import Image, ImageOps
from pydantic import Field, field_validator
from shapely.geometry import LineString, Point, Polygon

from .architecture import wall_line
from .floorplan_inference import classify_points
from .input_quality import InputCheck, SourceImageRejected
from .public_errors import diagnostic, public_diagnostic
from .recognition_contract import RecognitionOpening, RecognitionRoom
from .schemas import MAX_ROOMS, RoomKind, StrictModel
from .spatial.rules import RULES
from .store import message_fields
from .wall_evidence import wall_findings

Pixel = Annotated[float, Field(ge=0, le=4096, allow_inf_nan=False)]
PixelPoint = Annotated[list[Pixel], Field(min_length=2, max_length=2)]


def opening_name(kind):
    codes = {
        "wall": "wall_label",
        "window": "opening_window",
        "door": "opening_door",
        "passage": "opening_passage",
    }
    return diagnostic(codes[kind])


class ImageWall(StrictModel):
    a: PixelPoint
    b: PixelPoint


class ImageOpening(StrictModel):
    kind: Literal["door", "window", "passage"]
    a: PixelPoint
    b: PixelPoint
    certainty: Literal["clear", "uncertain"]


class ImageLabel(StrictModel):
    name: str = Field(min_length=1, max_length=60)
    kind: RoomKind
    point: PixelPoint
    certainty: Literal["clear", "uncertain"]


class DimensionEvidence(StrictModel):
    a: PixelPoint
    b: PixelPoint
    meters: float = Field(gt=0, le=60)
    evidence: str = Field(min_length=4, max_length=180)


class DetailRegion(StrictModel):
    box: Annotated[list[Pixel], Field(min_length=4, max_length=4)] = Field(description="Original image box [left,top,right,bottom] using coordinates of both corners")
    reason: str = Field(min_length=4, max_length=180)


class SourceEvidence(StrictModel):
    input_check: InputCheck
    outline_px: list[PixelPoint] = Field(max_length=RULES["maxOutlinePoints"], description="Actual outline with external recesses. Leave empty on rejection.")
    walls_px: list[ImageWall] = Field(max_length=RULES["maxWalls"], description="Visible wall centerlines only, independent of room function")
    openings_px: list[ImageOpening] = Field(default_factory=list, max_length=RULES["maxOpenings"], description="Both endpoints of visible doors, windows and passages on wall lines in full-image pixels.")
    labels: list[ImageLabel] = Field(max_length=MAX_ROOMS, description="Centers of rooms with visible names or recognizable uses only")
    dimensions: list[DimensionEvidence] = Field(max_length=12, description="Reliable dimension annotations and corresponding pixel spans. Omit illegible values.")
    regions: list[DetailRegion] = Field(max_length=3, description="Dense or unclear areas needing a closer look. Leave empty for clear, simple plans.")
    warnings: list[str] = Field(max_length=15)


class PixelRoom(RecognitionRoom):
    polygon: list[PixelPoint] = Field(min_length=3, max_length=RULES["maxRoomCorners"])


class PixelWall(StrictModel):
    id: str = Field(min_length=1, max_length=40)
    a: PixelPoint
    b: PixelPoint
    t: float = Field(gt=0, le=256, description="Wall thickness in original pixels")
    h: float = Field(ge=0.3, le=4.5, description="Wall height in meters")
    ext: bool
    boundary_type: Literal["wall", "parapet", "glass_railing", "glazing"] = "wall"
    sill_height: float = Field(default=0, ge=0, le=4.5)
    finish: Literal["default", "white", "cream", "sage", "gray"] = "default"

    @field_validator("finish", mode="before")
    @classmethod
    def normalize_finish(cls, value):
        if isinstance(value, str) and value not in {"default", "white", "cream", "sage", "gray"}:
            return "default"
        return value


class DoorLeafPixels(StrictModel):
    hinge: PixelPoint
    tip: PixelPoint


class PixelOpening(RecognitionOpening):
    offset: float = Field(ge=0, le=8192, description="Distance along the wall from its start in original pixels")
    width: float = Field(gt=0, le=8192, description="Opening width in original pixels")
    leaf_px: DoorLeafPixels | None = Field(default=None, description="Pivot and tip of a visible open single hinged door leaf in full-image pixels, otherwise null")


class PixelLayoutExtraction(StrictModel):
    input_check: InputCheck
    title: str = Field(min_length=1, max_length=80)
    confidence: float = Field(ge=0, le=1)
    scale_note: str = Field(max_length=800)
    warnings: list[str] = Field(max_length=30)
    outline: list[PixelPoint] = Field(max_length=RULES["maxOutlinePoints"])
    rooms: list[PixelRoom] = Field(max_length=MAX_ROOMS)
    walls: list[PixelWall] = Field(max_length=RULES["maxWalls"])
    openings: list[PixelOpening] = Field(max_length=RULES["maxOpenings"])


def validate_evidence(evidence, image_size):
    if evidence.input_check.status == "rejected":
        raise SourceImageRejected(evidence.input_check)
    width, height = image_size
    points = [*evidence.outline_px, *(p for w in evidence.walls_px for p in (w.a, w.b)), *(l.point for l in evidence.labels), *(p for d in evidence.dimensions for p in (d.a, d.b))]
    points.extend(p for o in evidence.openings_px for p in (o.a, o.b))
    if any(p[0] > width or p[1] > height for p in points):
        raise ValueError(diagnostic("source_pixel_bounds"))
    if len(evidence.outline_px) < 3:
        raise ValueError(diagnostic("source_outline_missing"))
    if any(w.a == w.b for w in evidence.walls_px):
        raise ValueError(diagnostic("source_zero_wall"))
    if any(o.a == o.b for o in evidence.openings_px):
        raise ValueError(diagnostic("source_opening_endpoints"))
    shape = Polygon(evidence.outline_px)
    if not shape.is_valid or shape.area < 16:
        raise ValueError(diagnostic("source_outline_invalid"))
    for region in evidence.regions:
        left, top, right, bottom = region.box
        if not (left < right <= width and top < bottom <= height):
            raise ValueError(diagnostic("source_region_invalid"))
    return evidence


def consistent_door_widths(evidence):
    return _width_cluster(
        (opening.a, opening.b) for opening in evidence.openings_px
        if opening.kind == "door" and opening.certainty == "clear"
    )


def _width_cluster(spans):
    """重复标记同一洞口不能当作独立的比例参考。"""
    doors = []
    for start, end in spans:
        width = math.dist(start, end)
        if width < 8:
            continue
        center = tuple((a + b) / 2 for a, b in zip(start, end))
        if not any(math.dist(center, old_center) < min(width, old_width) / 2
                   for old_center, old_width in doors):
            doors.append((center, width))
    if len(doors) < 3:
        return []
    typical = median(width for _, width in doors)
    cluster = [width for _, width in doors if abs(width / typical - 1) <= 0.15]
    return cluster if len(cluster) >= max(3, math.ceil(len(doors) * 2 / 3)) else []


def alignment_from_evidence(evidence, image_size):
    xs, ys = zip(*evidence.outline_px)
    # A reversed or repeated measurement is not independent support for a scale.
    anchors = []
    for d in evidence.dimensions:
        if math.dist(d.a, d.b) < 8:
            continue
        if any(abs(d.meters / old.meters - 1) <= .01 and
               _span_distance(d.a, d.b, old.a, old.b) <= 2 for old in anchors):
            continue
        anchors.append(d)
    ratios = [d.meters / math.dist(d.a, d.b) for d in anchors]
    warnings = list(evidence.warnings)
    basis = {"method": "median_read_dimensions", "anchor_count": len(ratios)}
    uncertain_scale = not ratios
    if ratios:
        scale = median(ratios)
        inliers = [r for r in ratios if abs(r / scale - 1) <= .05]
        if len(inliers) >= 2 and 2 * len(inliers) > len(ratios) and len(inliers) < len(ratios):
            scale = median(inliers)
            basis.update(anchor_count=len(inliers), excluded_count=len(ratios) - len(inliers))
        if max(ratios) / min(ratios) > 1.08 or len(inliers) < len(ratios):
            uncertain_scale = True
            warnings.append(diagnostic("scale_inconsistent"))
    else:
        scale = 10 / max(max(xs) - min(xs), max(ys) - min(ys))
        basis["method"] = "estimated_long_edge_10m"
        widths = consistent_door_widths(evidence)
        # 只在默认比例把多处相似且清晰的门洞都压得明显过窄时替换估值。
        if widths and 0.34 <= median(widths) * scale < 0.60:
            scale = 0.85 / median(widths)
            basis.update(method="estimated_door_width", door_count=len(widths), assumed_width_m=0.85)
            warnings.append(door_scale_note(basis))
        else:
            warnings.append(diagnostic("scale_long_edge"))
    if min(image_size) < 700:
        warnings.append(diagnostic("source_low_resolution", width=image_size[0], height=image_size[1]))
    return {"version": 1, "image_width": image_size[0], "image_height": image_size[1],
            "origin_px": [min(xs), min(ys)], "meters_per_pixel": scale,
            "scale_uncertain": uncertain_scale, "warnings": list(dict.fromkeys(warnings)),
            "scale_basis": basis,
            "evidence_outline": evidence.outline_px, "findings": [], "views": []}


def door_scale_note(basis):
    return diagnostic(
        "scale_door_width", doors=basis["door_count"], width=f"{basis['assumed_width_m']:.2f}"
    )


def _without_estimate(warnings):
    # Refinement runs before persistence. Remove only our typed estimate, not
    # free text from the image reader, even if it contains the same wording.
    return [
        note for note in warnings
        if getattr(note, "code", None) not in {"scale_long_edge", "scale_door_width"}
    ]


def _door_leaf_pose(opening, wall, leaf, alignment):
    """Resolve a visibly open leaf in image axes (x right, y down)."""
    if not leaf or not wall or opening["kind"] != "door" or opening["door_style"] != "hinged":
        return
    hinge, tip = leaf["hinge"], leaf["tip"]
    if any(x > alignment["image_width"] or y > alignment["image_height"] for x, y in (hinge, tip)):
        return
    centerline = LineString([wall.a, wall.b])
    width = opening["width"]
    if centerline.length == 0 or width < 8:
        return
    jambs = [centerline.interpolate(offset) for offset in (opening["offset"], opening["offset"] + width)]
    hinge_point = Point(hinge)
    distances = [jamb.distance(hinge_point) for jamb in jambs]
    # 厚墙上的铰链可能画在墙面，沿墙方向仍应对准门框。
    projected = centerline.project(hinge_point)
    on_jamb = (
        min(distances) <= width * .4
        and centerline.distance(hinge_point) <= wall.t / 2
        and min(abs(projected - opening["offset"]), abs(projected - opening["offset"] - width)) <= width * .1
    )
    if (min(distances) > width * .3 and not on_jamb) or not .6 * width <= math.dist(hinge, tip) <= 1.4 * width:
        return
    at_end = distances[1] < distances[0]
    fixed, opposite = reversed(jambs) if at_end else jambs
    cross = (opposite.x - fixed.x) * (tip[1] - hinge[1]) - (opposite.y - fixed.y) * (tip[0] - hinge[0])
    if abs(cross) < 0.2 * width * width:
        return
    return ("end" if at_end else "start", "right" if cross > 0 else "left",
            [point.coords[0] for point in jambs])


def audit_calibration(alignment, audit):
    """Keep the primary pixel origin. Only the common unit conversion can change."""
    if alignment["scale_basis"]["anchor_count"]:
        return alignment
    size = alignment["image_width"], alignment["image_height"]
    other = alignment_from_evidence(validate_evidence(audit, size), size)
    basis = other["scale_basis"]
    if basis["anchor_count"] < 2 or other["scale_uncertain"]:
        return alignment
    return {
        **alignment,
        "meters_per_pixel": other["meters_per_pixel"],
        "scale_basis": {**basis, "read": "source_audit"},
        "scale_uncertain": False,
        "warnings": _without_estimate(alignment["warnings"]),
    }


def refine_estimated_scale(output, alignment):
    """长边估值同时压缩多间卧室和多扇单开门时，用细读的门洞复核。"""
    if alignment["scale_basis"]["method"] != "estimated_long_edge_10m":
        return alignment
    scale = alignment["meters_per_pixel"]
    bedrooms = [Polygon(room.polygon) for room in output.rooms if room.kind == "bedroom"]
    small = [room for room in bedrooms if room.area * scale**2 < 8]
    if len(small) < 2:
        return alignment
    # 狭长房间即使面积超过 4 平，也可能连两米的床都无法横放。
    require_leaf_match = sum(room.area * scale**2 < 4 for room in small) < 2
    if require_leaf_match and all(min(x1 - x0, y1 - y0) * scale >= 2
                                  for x0, y0, x1, y1 in (room.bounds for room in small)):
        return alignment
    walls = {wall.id: wall for wall in output.walls}
    spans = []
    for opening in output.openings:
        leaf = opening.leaf_px
        if not leaf:
            continue
        if require_leaf_match and abs(math.dist(leaf.hinge, leaf.tip) / opening.width - 1) > .1:
            continue
        pose = _door_leaf_pose(opening.model_dump(), walls.get(opening.wall_id), leaf.model_dump(), alignment)
        if pose:
            spans.append(pose[2])
    widths = _width_cluster(spans)
    limit = .50 if require_leaf_match else .60
    if len(widths) < 4 or not .34 <= median(widths) * scale < limit:
        return alignment
    basis = {"method": "estimated_door_width", "anchor_count": 0, "door_count": len(widths),
             "assumed_width_m": 0.85, "evidence": "pixel_door_leaves"}
    warnings = _without_estimate(alignment["warnings"])
    return {**alignment, "meters_per_pixel": 0.85 / median(widths), "scale_basis": basis,
            "warnings": [*warnings, door_scale_note(basis)]}


def _refine_opening_span(opening, wall, spans, openings, scale):
    """Correct small along-wall drift only where two readers agree on both ends."""
    if not wall or opening["kind"] == "passage":
        return
    line = LineString([wall.a, wall.b])
    start = opening["offset"]
    end = start + opening["width"]
    if end > line.length:
        return
    limit = min(0.16 / scale, opening["width"] * 0.18)
    matches = []
    for span in spans:
        if span["kind"] != opening["kind"]:
            continue
        points = [Point(span["a"]), Point(span["b"])]
        if any(line.distance(p) > min(wall.t / 2, 0.08 / scale) for p in points):
            continue
        left, right = sorted(line.project(p) for p in points)
        if left <= 0 or right >= line.length:
            continue
        if max(abs(left - start), abs(right - end)) <= limit:
            matches.append((left, right, span["resolution_px"]))
    if len(matches) != 1:
        return

    left, right, resolution = matches[0]
    # Leave room for two mask pixels of reader disagreement and one of
    # quantisation. A drifting end should not move the opposite jamb.
    tolerance = max(1.5, 3 * resolution)
    if abs(left - start) <= tolerance:
        left = start
    if abs(right - end) <= tolerance:
        right = end
    if (left, right) == (start, end):
        return
    if opening["kind"] == "door" and (right - left) * scale < 0.55:
        return
    if any(
        other is not opening and other["wall_id"] == wall.id
        and other["offset"] < right and other["offset"] + other["width"] > left
        for other in openings
    ):
        return
    opening.update(offset=left, width=right - left)


def pixel_wire(output, alignment):
    if output.input_check.status == "rejected":
        raise SourceImageRejected(output.input_check)
    data = output.model_dump()
    origin, scale = alignment["origin_px"], alignment["meters_per_pixel"]
    basis = alignment.get("scale_basis", {}).get("method")
    count = alignment.get("scale_basis", {}).get("anchor_count", 0)
    if basis == "median_read_dimensions":
        data["scale_note"] = message_fields("estimatedScale", count)["message"]
    elif basis == "estimated_door_width":
        data["scale_note"] = door_scale_note(alignment["scale_basis"])
    else:
        data["scale_note"] = message_fields("defaultScale")["message"]

    def point(p):
        if p[0] > alignment["image_width"] or p[1] > alignment["image_height"]:
            raise ValueError(diagnostic("source_position_invalid"))
        return [(p[0] - origin[0]) * scale, (p[1] - origin[1]) * scale]

    data["outline"] = [point(p) for p in data["outline"]]
    for room in data["rooms"]:
        room["polygon"] = [point(p) for p in room["polygon"]]
    for wall in data["walls"]:
        wall["a"], wall["b"] = point(wall["a"]), point(wall["b"])
        wall["t"] *= scale
    pixel_walls = {wall.id: wall for wall in output.walls}
    local = alignment.get("local_segmentation", {})
    spans = local.get("opening_review", {}).get("supported_spans", [])
    if spans and not local.get("outline_checks"):
        for opening in data["openings"]:
            wall = pixel_walls.get(opening["wall_id"])
            _refine_opening_span(opening, wall, spans, data["openings"], scale)
    for opening in data["openings"]:
        leaf = opening.pop("leaf_px")
        pose = _door_leaf_pose(opening, pixel_walls.get(opening["wall_id"]), leaf, alignment)
        if pose:
            opening["hinge"], opening["swing"], _ = pose
        opening["offset"] *= scale
        opening["width"] *= scale
    return data


def detail_views(source, workspace, evidence, *, prefix="recognition-detail", contrast_regions=()):
    """At most three same-coordinate crops from the source."""
    views = []
    paths = []
    with Image.open(source) as image:
        for region in evidence.regions[:3]:
            left, top, right, bottom = region.box
            dx, dy = (right - left) * 0.15, (bottom - top) * 0.15
            box = (max(0, math.floor(left - dx)), max(0, math.floor(top - dy)),
                   min(image.width, math.ceil(right + dx)), min(image.height, math.ceil(bottom + dy)))
            if min(box[2] - box[0], box[3] - box[1]) < 24:
                continue
            if any(v["box"] == list(box) for v in views):
                continue
            path = workspace / f"{prefix}-{len(views) + 1}.png"
            crop = image.crop(box)
            # Contrast enhancement preserves pixel positions and the original reason.
            enhanced = region.box in contrast_regions
            if enhanced:
                crop = ImageOps.autocontrast(crop.convert("L"), cutoff=1)
            crop.save(path)
            paths.append(path)
            views.append({
                "image_index": len(views) + 2,
                "box": list(box),
                "reason": region.reason,
                "contrast_enhanced": enhanced,
                "coordinate_rule": "Add [left,top] to crop coordinates and return all points in full-image pixels.",
            })
    return paths, views


def _span_distance(a, b, c, d):
    """Largest endpoint error under the better of the two wall directions."""
    return min(max(math.dist(a, c), math.dist(b, d)),
               max(math.dist(a, d), math.dist(b, c)))


def opening_constraint(observation, walls, origin, scale):
    """Project a disputed span onto a plausible wall without snapping its ends."""
    points = [((p[0] - origin[0]) * scale, (p[1] - origin[1]) * scale)
              for p in (observation.a, observation.b)]
    span = math.dist(*points)
    best = None
    for identifier, line in walls.items():
        if not line.length:
            continue
        (x, y), (u, v) = line.coords
        dx, dy = (u - x) / line.length, (v - y) / line.length
        lo, hi = sorted((a - x) * dx + (b - y) * dy for a, b in points)
        distance = max(abs((a - x) * dy - (b - y) * dx) for a, b in points)
        overlap = min(line.length, hi) - max(0, lo)
        if hi - lo < 0.97 * span or distance > max(3 * scale, 0.15) or overlap < span / 2:
            continue
        score = distance + span - overlap
        if best is None or score < best[0]:
            best = score, {
                "wall_id": identifier,
                "wall_length_m": round(line.length, 4),
                "observed_offsets_m": [round(lo, 4), round(hi, 4)],
                "out_of_bounds": lo < -1e-6 or hi > line.length + 1e-6,
            }
    return best[1] if best else None


def opening_findings(layout, evidence, alignment):
    """Match clearly observed spans one-to-one; an omitted observation proves nothing."""
    clear = []
    for o in evidence.openings_px:
        if o.certainty != "clear" or math.dist(o.a, o.b) < 8:
            continue
        if not any(old.kind == o.kind and _span_distance(o.a, o.b, old.a, old.b) <= 2 for old in clear):
            clear.append(o)
    if not clear:
        return []
    ox, oy = alignment["origin_px"]
    scale = alignment["meters_per_pixel"]
    walls = {w["id"]: wall_line(w) for w in layout["walls"]}
    candidates = []
    for opening in layout["openings"]:
        wall = walls[opening["wall_id"]]
        start = wall.interpolate(opening["offset"])
        end = wall.interpolate(opening["offset"] + opening["width"])
        candidates.append((opening["kind"], (start.x, start.y), (end.x, end.y)))

    choices = []
    other_kinds = []
    for o in clear:
        a, b = [((x - ox) * scale, (y - oy) * scale) for x, y in (o.a, o.b)]
        span = math.dist(a, b)
        # Ignore small differences in where a reader placed the jambs on a thick line.
        # Tighten longitudinal placement on high-resolution plans. A wide
        # sliding door does not justify a 35 cm translation of both jambs.
        tolerance = max(3 * scale, min(0.18, span * 0.2))
        nearby = []
        alternatives = set()
        for index, (kind, c, d) in enumerate(candidates):
            distance = _span_distance(a, b, c, d)
            if distance > tolerance:
                continue
            if kind == o.kind:
                center_error = math.dist(((a[0]+b[0])/2, (a[1]+b[1])/2),
                                         ((c[0]+d[0])/2, (c[1]+d[1])/2))
                if center_error > max(.10, 3 * scale) + 1e-6:
                    continue
                nearby.append((distance, index))
            else:
                alternatives.add(kind)
        choices.append([index for _, index in sorted(nearby)])
        other_kinds.append(alternatives)

    # Keep an adjacent opening available if another observation can only match that one.
    owners = {}

    def match(observation, visited):
        for index in choices[observation]:
            if index in visited:
                continue
            visited.add(index)
            if index not in owners or match(owners[index], visited):
                owners[index] = observation
                return True
        return False

    findings = []
    for i, o in enumerate(clear):
        if match(i, set()):
            continue
        xs, ys = zip(o.a, o.b)
        padding = max(4, math.dist(o.a, o.b) * 0.25)
        name = opening_name(o.kind)
        message = diagnostic("source_opening_missing", opening=name)
        if len(other_kinds[i]) == 1 and not choices[i]:
            actual = opening_name(next(iter(other_kinds[i])))
            message = diagnostic("source_opening_kind", opening=name, actual=actual)
        constraint = opening_constraint(o, walls, (ox, oy), scale)
        if constraint and constraint["out_of_bounds"]:
            message = diagnostic("source_opening_overhang", opening=name)
        findings.append({
            "code": "opening_mismatch", "blocking": True, "expected_kind": o.kind,
            "wall_projection": constraint,
            "message": message,
            "box": [max(0, min(xs) - padding), max(0, min(ys) - padding),
                    min(alignment["image_width"], max(xs) + padding), min(alignment["image_height"], max(ys) + padding)],
        })
    return findings


def compare_source(layout, evidence, alignment, *, source=None):
    origin, scale = alignment["origin_px"], alignment["meters_per_pixel"]

    def px(p):
        return [p["x"] / scale + origin[0], p["y"] / scale + origin[1]]

    expected = Polygon(evidence.outline_px)
    actual = Polygon([px(p) for p in layout["outline"]])
    findings = opening_findings(layout, evidence, alignment)
    overlap = actual.intersection(expected).area / actual.union(expected).area
    from .local_structure_repair import outline_differences

    regions = outline_differences(actual, expected, scale) if overlap < 1 else []
    findings.extend(regions)
    if overlap < 0.9 and not regions:
        findings.append({
            "code": "outline_mismatch", "message": diagnostic("source_outline_mismatch"), "blocking": True
        })
    clear = [label for label in evidence.labels if label.certainty == "clear"]
    expected_beds = sum(label.kind == "bedroom" for label in clear)
    actual_beds = sum(room["kind"] == "bedroom" for room in layout["rooms"])
    uncertain_bedrooms = any(label.kind == "bedroom" and label.certainty == "uncertain" for label in evidence.labels)
    if expected_beds and not uncertain_bedrooms and expected_beds != actual_beds:
        findings.append({
            "code": "bedroom_count", "blocking": True,
            "message": diagnostic("source_bedroom_count", expected=expected_beds, actual=actual_beds),
        })
    for label in clear:
        if label.kind in {"hall", "other"}:
            continue
        kinds = {"living", "dining"} if label.kind in {"living", "dining"} else {label.kind}
        shapes = [Polygon([px(p) for p in room["polygon"]]) for room in layout["rooms"] if room["kind"] in kinds]
        # Labels can sit on a border; allow a small pixel tolerance, not an
        # entire room of slack. Unknown functions remain user decisions.
        if not any(shape.buffer(3).covers(Point(label.point)) for shape in shapes):
            x, y = label.point
            findings.append({
                "code": "room_position", "expected_kind": label.kind, "blocking": True,
                "message": diagnostic("source_room_position", name=label.name),
                "box": [max(0, x - 20), max(0, y - 20),
                        min(alignment["image_width"], x + 20), min(alignment["image_height"], y + 20)],
            })
    findings.extend(wall_findings(layout, evidence, alignment, source=source))
    if alignment["scale_uncertain"]:
        findings.append({"code": "scale_uncertain", "message": diagnostic("scale_estimated"),
                         "blocking": bool(alignment.get("scale_basis", {}).get("anchor_count"))})
    return {"outline_overlap": round(overlap, 4), "findings": findings}


def _pale_wall_support(gray, centers, direction, radius, mask):
    """Check the stroke inside the candidate wall against the paper on both sides."""
    normal = np.array([-direction[1], direction[0]])
    flank = 2 * radius + 2
    offsets = np.r_[[-flank - 1, -flank], np.arange(-radius, radius + 1), [flank, flank + 1]]
    coords = np.rint(centers[:, None, :] + offsets[None, :, None] * normal).astype(int)
    height, width = gray.shape
    inside = ((coords[:, :, 0] >= 0) & (coords[:, :, 0] < width)
              & (coords[:, :, 1] >= 0) & (coords[:, :, 1] < height)).all(axis=1)
    if inside.mean() < .8:
        return False
    x, y = coords[inside].transpose(2, 0, 1)
    levels = gray[y, x].astype(float)
    paper = np.minimum(levels[:, :2].mean(axis=1), levels[:, -2:].mean(axis=1))
    contrast = paper[:, None] - levels[:, 2:-2]
    stroke_coords = coords[inside, 2:-2]

    def continuous_band(min_contrast, min_width):
        # Only count an unbroken band reaching the centerline (±1 px).
        # On diagonals two offsets can round to the same source pixel.
        dark = contrast >= min_contrast
        supported = np.zeros(len(dark), dtype=bool)
        first_start = max(0, radius - min_width)
        last_start = min(radius + 1, dark.shape[1] - min_width)
        for start in range(first_start, last_start + 1):
            end = start + min_width - 1
            distinct = (stroke_coords[:, start] != stroke_coords[:, end]).any(axis=1)
            supported |= dark[:, start:end + 1].all(axis=1) & distinct
        return supported.sum() >= .8 * len(centers)

    if not continuous_band(12, 2):
        return False
    kind = classify_points(mask, centers[inside], (width, height)) if mask is not None else None
    if kind in {"window", "door"}:
        return False
    return kind == "wall" or continuous_band(25, max(3, radius))


def image_wall_findings(source, layout, alignment, *, mask=None):
    """Conservative ink-support hints, not wall segmentation or ground truth.

    Exclude openings and skip low-contrast plans. Empty white space behind a
    long proposed wall can flag disagreement even when two AI reads agree.
    """
    with Image.open(source) as image:
        gray = np.asarray(image.convert("L"))
    dark = gray < 110
    if not 0.02 <= float(dark.mean()) <= 0.5:
        return []
    origin, scale = alignment["origin_px"], alignment["meters_per_pixel"]
    findings = []
    for wall in layout["walls"]:
        if wall.get("boundary_type") in {"glass_railing", "glazing"}:
            continue
        a = np.array([wall["start"]["x"] / scale + origin[0], wall["start"]["y"] / scale + origin[1]])
        b = np.array([wall["end"]["x"] / scale + origin[0], wall["end"]["y"] / scale + origin[1]])
        length = float(np.linalg.norm(b - a))
        if length < 32:
            continue
        radius = max(2, min(7, math.ceil(wall["thickness"] / scale / 2)))
        samples = []
        centers = []
        openings = [o for o in layout["openings"] if o["wall_id"] == wall["id"]]
        for fraction in np.linspace(0.05, 0.95, min(300, max(16, int(length / 2)))):
            offset = fraction * length * scale
            if any(o["offset"] - scale * 2 <= offset <= o["offset"] + o["width"] + scale * 2 for o in openings):
                continue
            x, y = np.rint(a + (b - a) * fraction).astype(int)
            if 0 <= x < gray.shape[1] and 0 <= y < gray.shape[0]:
                centers.append((x, y))
                samples.append(bool(dark[max(0, y-radius):y+radius+1, max(0, x-radius):x+radius+1].any()))
        if len(samples) >= 12 and sum(samples) / len(samples) < 0.2:
            if _pale_wall_support(gray, np.array(centers), (b - a) / length, radius, mask):
                continue
            support = sum(samples) / len(samples)
            findings.append({"code": "weak_image_wall", "wall_id": wall["id"], "support": round(support, 3),
                "message": diagnostic("source_wall_weak", wall=wall['id']),
                "blocking": support < 0.1,
                "box": [max(0, float(min(a[0], b[0])) - radius), max(0, float(min(a[1], b[1])) - radius),
                        min(gray.shape[1], float(max(a[0], b[0])) + radius), min(gray.shape[0], float(max(a[1], b[1])) + radius)]})
    return sorted(findings, key=lambda f: f["support"])[:6]


def save_alignment(workspace, alignment):
    """Add translation data only to the overlay artifact, outside AI inputs."""
    def with_diagnostics(group):
        findings = []
        for finding in group.get("findings", []):
            message = public_diagnostic(finding.get("message"))
            findings.append({**finding, **message.fields()} if message else finding)
        return {**group, "findings": findings}

    artifact = with_diagnostics(alignment)
    if alignment.get("local_segmentation"):
        artifact["local_segmentation"] = with_diagnostics(alignment["local_segmentation"])
    (workspace / "source-alignment.json").write_text(
        json.dumps(artifact, ensure_ascii=False), encoding="utf-8"
    )


def update_comparison(alignment, comparison, *, independent=False):
    result = copy.deepcopy(alignment)
    result.update(comparison)
    result["independent_review"] = independent
    return result

"""Use local pixel evidence to choose original-resolution opening crops."""

from collections import Counter
from math import dist

import numpy as np
from shapely.geometry import LineString, Polygon, box

from .floorplan_inference import CLASSES, classify_span, opening_components
from .source_evidence import DetailRegion

NAMES = {"wall": "墙体", "window": "窗", "door": "门", "passage": "通道"}


def opening_box(a, b, image_size, padding=None):
    margin = padding if padding is not None else max(24, dist(a, b) * 0.38)
    return [
        max(0, min(a[0], b[0]) - margin),
        max(0, min(a[1], b[1]) - margin),
        min(image_size[0], max(a[0], b[0]) + margin),
        min(image_size[1], max(a[1], b[1]) + margin),
    ]


def opening_blobs(mask, image_size):
    """Collect coherent door/window regions in source-image coordinates."""
    height, width = mask.shape
    return [
        (
            area,
            kind,
            box(
                left * image_size[0] / width,
                top * image_size[1] / height,
                right * image_size[0] / width,
                bottom * image_size[1] / height,
            ),
        )
        for area, kind, (left, top, right, bottom) in opening_components(mask)
    ]


def _supported_span(observed, mask, image_size):
    """Require a wall-to-opening transition at both independently read jambs."""
    if observed.certainty != "clear":
        return None
    height, width = mask.shape
    ratio = np.array([width, height]) / image_size
    ends = np.array([observed.a, observed.b]) * ratio
    length = dist(*ends)
    if length < 18:
        return None

    # Sample strips just inside and outside each end, in mask coordinates.
    # A matching centre alone cannot locate the ends of a long window.
    direction = (ends[1] - ends[0]) / length
    normal = np.array([-direction[1], direction[0]])
    offsets = np.arange(-5.5, 6)
    jambs = []
    for end, inward in ((ends[0], direction), (ends[1], -direction)):
        centers = end + offsets[:, None] * inward
        samples = centers[:, None, :] + np.arange(-3, 4)[:, None] * normal
        x, y = np.floor(samples).astype(int).transpose(2, 0, 1)
        if x.min() < 0 or x.max() >= width or y.min() < 0 or y.max() >= height:
            return None
        strips = mask[y, x]
        wall = (strips == CLASSES.index("wall")).sum(axis=1) >= 2
        aperture = (strips == CLASSES.index(observed.kind)).sum(axis=1) >= 2
        if wall[:4].sum() < 3 or aperture[-4:].sum() < 3:
            return None
        outside = offsets[wall][-1]
        inside = offsets[aperture][0]
        transition = (outside + inside) / 2
        if not 0 < inside - outside <= 3 or abs(transition) > 2:
            return None
        # Combine the first read with the local edge, without favouring
        # either when the mask is quantised or the drawing is low resolution.
        jambs.append(((end + inward * transition / 2) / ratio).tolist())
    return {
        "kind": observed.kind,
        "a": jambs[0],
        "b": jambs[1],
        "resolution_px": dist(observed.a, observed.b) / length,
    }


def _mixed_opening(segment, blobs, mask, image_size):
    """Look for adjacent door and window runs inside one uncertain opening."""
    min_length = 0.25 * segment.length
    parts = []
    for _, kind, bounds in blobs:
        portion = segment.intersection(bounds)
        if portion.length < min_length:
            continue
        if classify_span(mask, *portion.coords, image_size) != kind:
            continue
        parts.append((kind, bounds))
    if len(parts) != 2 or parts[0][0] == parts[1][0]:
        return []
    first, second = (bounds for _, bounds in parts)
    if segment.difference(first.union(second)).length > 0.1 * segment.length:
        return []
    return [
        {"kind": kind, "box": [round(x, 1) for x in bounds.bounds]}
        for kind, bounds in parts
    ]


def opening_review_bounds(target, alignment):
    """Keep both frames visible when the disputed span covers only one leaf."""
    if target["code"] != "opening_mismatch" or target.get("expected_kind") not in {"door", "window"}:
        return target["box"]
    bounds = box(*target["box"])
    local = alignment.get("local_segmentation") or {}
    for pair in local.get("opening_review", {}).get("mixed_openings", []):
        first, second = (box(*part["box"]) for part in pair)
        if bounds.covers(first.centroid) or bounds.covers(second.centroid):
            return bounds.union(first).union(second).bounds
    return target["box"]


def plan_opening_review(evidence, mask, image_size):
    """Keep the primary read. Crops are only for type conflicts; missing openings stay hints."""
    matches = 0
    uncertain = 0
    candidates = []
    supported_spans = []
    cloud_spans = []
    disputed_types = set()
    blobs = opening_blobs(mask, image_size)
    mixed = []
    for index, observed in enumerate(evidence.openings_px):
        segment = LineString([observed.a, observed.b])
        cloud_spans.append(segment)
        signal = classify_span(mask, observed.a, observed.b, image_size)
        if signal is None:
            uncertain += 1
            if observed.certainty == "uncertain" and observed.kind != "passage":
                parts = _mixed_opening(segment, blobs, mask, image_size)
                if parts and parts not in mixed:
                    mixed.append(parts)
        elif signal == observed.kind:
            matches += 1
            span = _supported_span(observed, mask, image_size)
            if span:
                supported_spans.append(span)
        elif observed.kind != "passage" or signal != "wall":
            if observed.kind != "passage":
                disputed_types.add(index)
            candidates.append(
                {
                    "decision": "conflict",
                    "box": opening_box(observed.a, observed.b, image_size),
                    "cloud": observed.kind,
                    "local": signal,
                }
            )

    # A blank mask cannot tell us a door is missing. A coherent positive detection
    # near a wall, away from every reported opening, can give us a region to inspect.
    outline = Polygon(evidence.outline_px).buffer(6)
    walls = [LineString([wall.a, wall.b]) for wall in evidence.walls_px]
    if walls:
        for _, kind, bounds in blobs:
            a, b, c, d = bounds.bounds
            gap = max(6, min(18, min(c - a, d - b) * 0.6))
            center = bounds.centroid
            if (
                not outline.covers(center)
                or min(w.distance(center) for w in walls) > gap
            ):
                continue
            if any(span.distance(bounds) <= gap for span in cloud_spans):
                continue
            candidates.append(
                {
                    "decision": "possible_missing",
                    "box": opening_box((a, b), (c, d), image_size),
                    "local": kind,
                }
            )

    regions = list(evidence.regions)
    occupied = []
    for region in regions:
        a, b, c, d = region.box
        dx, dy = (c - a) * 0.15, (d - b) * 0.15
        occupied.append(box(a - dx, b - dy, c + dx, d + dy))
    chosen = []
    new_crops = 0
    missing = [item for item in candidates if item["decision"] == "possible_missing"]
    conflicts = [item for item in candidates if item["decision"] == "conflict"]

    def overlaps(extent, items):
        return any(
            extent.intersection(box(*item["box"])).area >= extent.area * 0.6
            for item in items
        )

    # Type conflicts can spend the two-crop budget. A possible missing opening
    # only rides along as a hint, so it cannot start another local reread.
    for candidate in conflicts:
        extent = box(*candidate["box"])
        if overlaps(extent, chosen):
            continue
        covered = any(
            extent.intersection(view).area >= extent.area * 0.6 for view in occupied
        )
        if not covered:
            if len(regions) == 3 or new_crops == 2:
                continue
            regions.append(
                DetailRegion(
                    box=candidate["box"],
                    reason="核对这一区域的墙体与开口，保留墙端和相邻空间作为参照。",
                )
            )
            occupied.append(extent)
            new_crops += 1
        chosen.append(candidate)
        if len(chosen) == 3:
            break
    hinted = list(chosen)
    for candidate in missing:
        if len(hinted) == 3:
            break
        if overlaps(box(*candidate["box"]), hinted):
            continue
        hinted.append(candidate)

    summaries = {
        "agreement_count": matches,
        "supported_spans": supported_spans,
        "uncertain_count": uncertain,
        "conflict_count": len(conflicts),
        "possible_missing_count": len(missing),
        "selected_count": len(hinted),
        "new_crop_count": new_crops,
        "candidates": hinted,
        "mixed_openings": mixed[:3],
    }
    return regions, summaries, disputed_types


def cloud_opening_context(summary):
    return [
        {
            "box": candidate["box"],
            "hypothesis": f"本地像素支持{NAMES[candidate['local']]}",
            "first_read": NAMES[candidate["cloud"]]
            if "cloud" in candidate
            else "此处未定位洞口",
        }
        for candidate in summary["candidates"]
    ]


def outline_pixel_context(evidence, mask, image_size):
    """Flag an outer-edge disagreement only if several scanlines support it."""
    outline = Polygon(evidence.outline_px)
    height, width = mask.shape
    reported = {}
    for direction, field, along, across in (
        ("horizontal", mask, image_size[1] / height, image_size[0] / width),
        ("vertical", mask.T, image_size[0] / width, image_size[1] / height),
    ):
        across_pixels = field.shape[1] * across
        limits = np.flatnonzero((field > 0).sum(axis=1) >= 6)
        if len(limits) < 20:
            continue
        lines = []
        for index in np.linspace(limits[0], limits[-1], 13)[1:-1].round().astype(int):
            axis = round(float(index * along))
            band = field[max(0, index - 2) : index + 3] > 0
            stable = np.flatnonzero(band.sum(axis=0) >= 3)
            if len(stable) < 6:
                continue
            available = [
                round(float(stable[0] * across)),
                round(float((stable[-1] + 1) * across)),
            ]
            scan = (
                [(0, axis), (across_pixels, axis)]
                if direction == "horizontal"
                else [(axis, 0), (axis, across_pixels)]
            )
            section = outline.intersection(LineString(scan))
            if section.is_empty:
                if available[1] - available[0] >= across_pixels * 0.07:
                    lines.append({"position_px": axis, "local_bounds_px": available})
                continue
            bounds = section.bounds
            reported_bounds = bounds[::2] if direction == "horizontal" else bounds[1::2]
            mismatch = max(
                abs(a - b) for a, b in zip(reported_bounds, available, strict=True)
            )
            if mismatch >= max(12, across_pixels * 0.06):
                lines.append(
                    {
                        "position_px": axis,
                        "local_bounds_px": available,
                        "initial_bounds_px": [round(x) for x in reported_bounds],
                    }
                )
        if len(lines) >= 2:
            reported[direction] = lines[:5]
    return reported


def needs_manual_structure_review(comparison, local_findings):
    """Avoid one small patch when both the frame and several structural regions disagree."""
    blocking = Counter(f["code"] for f in comparison["findings"] if f["blocking"])
    return (
        comparison["outline_overlap"] < 0.90
        and blocking["opening_mismatch"] >= 3
        and blocking["missing_wall"] >= 2
        and bool(blocking["wall_position"])
        and not local_findings
    )


def mask_aperture_context(mask, image_size):
    """Describe bounded pixel regions directly, including candidates far from a bad draft."""
    blobs = opening_blobs(mask, image_size)
    spans = []
    for label in ("door", "window"):
        for _, kind, shape in [blob for blob in blobs if blob[1] == label][:12]:
            spans.append(
                {
                    "kind": kind,
                    "box": [round(value, 1) for value in shape.bounds],
                }
            )
    return spans

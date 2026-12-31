"""Run the local segmenter and compare its pixel evidence with candidate geometry."""

import json
import logging
import os
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from PIL import Image
from shapely.geometry import LineString

from .architecture import wall_line
from .floorplan_inference import classify_span
from .layoutlens_install import VERSION, prepare
from .public_errors import diagnostic
from .source_evidence import opening_name

MASK_FILE = "local-floorplan-mask.png"
WORKER = Path(__file__).with_name("floorplan_inference.py")
LOGGER = logging.getLogger(__name__)


def run_floorplan_evidence(data_dir, source, prepare_model=prepare):
    prepared = prepare_model(data_dir)
    if prepared is None:
        return None
    model, python = prepared
    custom = bool(os.getenv("STUDIO_FLOORPLAN_MODEL"))
    result = _run_model(model, python, source, 45)
    if result is None:
        return None
    mask, provider = result
    return mask, {
        "provider": provider,
        "artifact": MASK_FILE,
        "model": "custom" if custom else model.name,
        "version": None if custom else VERSION,
    }


def _run_model(model, python, source, timeout):
    try:
        with TemporaryDirectory(prefix="floorplan-", dir=source.parent) as scratch:
            file = Path(scratch) / MASK_FILE
            command = [
                python,
                str(WORKER),
                str(model.resolve()),
                str(source),
                str(file),
                "--device",
                os.getenv("STUDIO_FLOORPLAN_DEVICE") or "auto",
            ]
            result = subprocess.run(
                command,
                capture_output=True,
                check=True,
                timeout=timeout,
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
            )
            provider = json.loads(result.stdout)["provider"]
            with Image.open(file) as image:
                if image.mode != "P" or max(image.size) > 1024:
                    raise ValueError("Invalid local segmentation mask")
                mask = np.asarray(image).copy()
            if not (0 < np.count_nonzero(mask) <= mask.size * 0.65):
                return None
            if mask.max() > 3 or not np.any(mask == 1):
                return None
            file.replace(source.parent / MASK_FILE)
            return mask, provider
    except (
        OSError,
        ValueError,
        KeyError,
        TypeError,
        subprocess.SubprocessError,
    ) as error:
        LOGGER.warning("Local segmentation unavailable (%s)", type(error).__name__)
        return None


def compare_floorplan_mask(mask, layout, alignment):
    """Report positive class disagreement, without treating missing pixels as proof."""
    height, width = mask.shape
    ratio = np.array(
        [width / alignment["image_width"], height / alignment["image_height"]]
    )
    origin = np.array(alignment["origin_px"])
    scale = alignment["meters_per_pixel"]
    walls = {wall["id"]: wall_line(wall) for wall in layout["walls"]}
    findings = []

    for opening in layout["openings"]:
        if opening["kind"] not in {"window", "door"}:
            continue
        wall = walls[opening["wall_id"]]
        points = [
            wall.interpolate(offset)
            for offset in (opening["offset"], opening["offset"] + opening["width"])
        ]
        ends = np.array([(point.x, point.y) for point in points]) / scale + origin
        predicted = classify_span(
            mask, *ends, (alignment["image_width"], alignment["image_height"])
        )
        if predicted is None or predicted == opening["kind"]:
            continue
        kind = opening_name(opening["kind"])
        suggestion = opening_name(predicted)
        left, top = ends.min(axis=0).tolist()
        right, bottom = ends.max(axis=0).tolist()
        x_pad, y_pad = (4 / ratio).tolist()
        findings.append(
            {
                "code": "local_opening_disagreement",
                "blocking": False,
                "message": diagnostic("localOpeningConflict", kind=kind, suggestion=suggestion),
                "box": [
                    max(0.0, left - x_pad),
                    max(0.0, top - y_pad),
                    min(alignment["image_width"], right + x_pad),
                    min(alignment["image_height"], bottom + y_pad),
                ],
            }
        )
    return findings[:12]


def select_wall_repair_targets(mask, layout, alignment, findings):
    """Route actionable wall gaps to repair and keep uncertain signals for review."""
    if not findings:
        return [], []
    origin = np.array(alignment["origin_px"])
    scale = alignment["meters_per_pixel"]
    size = (alignment["image_width"], alignment["image_height"])
    known = []
    for wall in layout["walls"]:
        line = wall_line(wall)
        if (
            wall.get("boundary_type") in {"glass_railing", "glazing"}
            or line.length < 0.45
        ):
            continue
        points = np.asarray(line.coords) / scale + origin
        direction = (points[1] - points[0]) * scale / line.length
        # A cloud read may trace the edge of an already modeled wall. Keep
        # this tolerance near the wall thickness and capped in world units.
        radius = min(0.24 / scale, max(4, wall["thickness"] / scale + 2))
        kind = classify_span(mask, *points, size)
        known.append(
            (
                LineString(points).buffer(radius, cap_style="flat"),
                direction,
                line.length,
                kind,
            )
        )

    confirmed = [length for _, _, length, kind in known if kind == "wall"]
    verified = (
        len(confirmed) >= 3
        and sum(confirmed) >= sum(length for _, _, length, _ in known) * 0.5
    )
    targets, manual = [], []
    for finding in findings:
        kind = classify_span(mask, *finding["span_px"], size)
        segment = LineString(finding["span_px"])
        points = np.asarray(segment.coords)
        direction = (points[-1] - points[0]) / segment.length
        nearby = any(
            abs(direction @ existing_direction) >= 0.98
            and corridor.intersection(segment).length >= segment.length * 0.85
            for corridor, existing_direction, _, _ in known
        )
        if kind in {"door", "window"}:
            reason = "opening_supported"
        elif nearby:
            reason = "near_existing_wall"
        elif kind is None and verified:
            reason = "unconfirmed_wall"
        else:
            targets.append(finding)
            continue
        manual.append({**finding, "reason": reason})
    return targets, manual

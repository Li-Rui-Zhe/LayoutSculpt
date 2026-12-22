# Adapted from LayoutSculpt for standalone use in LayoutLens.
"""Segment a floor plan into walls, windows and doors on CPU."""

import argparse
import json
from collections import deque
from itertools import pairwise
from pathlib import Path

import numpy as np
from PIL import Image

CLASSES = ("background", "wall", "window", "door")
PALETTE = [(0, 0, 0), (21, 144, 104), (27, 118, 209), (177, 62, 182)]
CPU = "CPUExecutionProvider"
REFERENCE_OUTPUT = "layoutsculpt_reference_logits"


def classify_span(mask, a, b, image_size):
    """Return the dominant supported class along an aperture's span, or abstain."""
    height, width = mask.shape
    ratio = np.array([width, height]) / image_size
    if np.linalg.norm((np.asarray(b) - a) * ratio) < 8:
        return None
    return classify_points(mask, np.linspace(a, b, 21)[3:-3], image_size)


def classify_points(mask, centers, image_size):
    """Classify retained source-image samples, including disjoint solid spans around openings."""
    height, width = mask.shape
    points = np.rint(centers * (np.array([width, height]) / image_size)).astype(int)
    samples = []
    for x, y in points:
        if 0 <= x < width and 0 <= y < height:
            band = mask[max(0, y - 2) : y + 3, max(0, x - 2) : x + 3]
            samples.append(np.bincount(band.ravel(), minlength=4)[1:] >= 3)
    if len(samples) < 12:
        return None
    ranked = sorted(
        zip(CLASSES[1:], np.mean(samples, axis=0), strict=True),
        key=lambda item: -item[1],
    )
    (kind, coverage), (_, second) = ranked[:2]
    return kind if coverage >= 0.8 and second <= 0.2 else None


def cpu_session(ort, model):
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    session = ort.InferenceSession(model, sess_options=options, providers=[CPU])
    session.disable_fallback()
    if session.get_providers() != [CPU]:
        raise RuntimeError(
            "LayoutLens requires the ONNX Runtime CPU execution provider"
        )
    inputs = session.get_inputs()
    if len(inputs) != 1 or inputs[0].type != "tensor(float)":
        raise ValueError("The model must accept one float32 RGB input")
    shape = inputs[0].shape
    if len(shape) != 4 or shape[:2] != [1, 3]:
        raise ValueError("Expected an input tensor with shape [1, 3, H, W]")
    height, width = shape[2:]
    if not all(isinstance(n, int) and 128 <= n <= 1024 for n in (height, width)):
        raise ValueError(
            "Input height and width must be fixed at 128 to 1024 pixels each"
        )
    return session


def read_image(path):
    """Composite transparent plans onto white for both training and inference."""
    with Image.open(path) as source:
        image = Image.new("RGBA", source.size, "white")
        image.alpha_composite(source.convert("RGBA"))
        image = image.convert("RGB")
    image.thumbnail((4096, 4096))
    return image


def image_tensor(image, width, height):
    pixels = (
        np.asarray(
            image.resize((width, height), Image.Resampling.BILINEAR),
            dtype=np.float32,
        )
        / 255
    )
    mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
    std = np.array([0.229, 0.224, 0.225], dtype=np.float32)
    return ((pixels - mean) / std).transpose(2, 0, 1)[None]


def segmentation_mask(logits):
    weights = np.exp(logits - logits.max(axis=0))
    classes = logits.argmax(axis=0).astype(np.uint8)
    classes[1 / weights.sum(axis=0) < 0.80] = 0
    return classes


def opening_components(mask):
    """Return reviewable components with exclusive right/bottom in mask pixels."""
    # A zero border lets the four-neighbour traversal use flat offsets even
    # for doors on the edge. The supplied mask stays read-only.
    padded = np.pad(mask.astype(np.uint8, copy=False), 1)
    stride = padded.shape[1]
    remaining = bytearray(padded)
    pending = deque()
    blobs = []
    for start in np.flatnonzero(padded >= 2).tolist():
        kind = remaining[start]
        if not kind:
            continue
        pending.append(start)
        remaining[start] = 0
        top, left = divmod(start, stride)
        bottom, right = top, left
        area = 0
        while pending:
            index = pending.popleft()
            row, col = divmod(index, stride)
            area += 1
            left, right = min(left, col), max(right, col)
            top, bottom = min(top, row), max(bottom, row)
            for neighbour in (index - stride, index + stride, index - 1, index + 1):
                if remaining[neighbour] == kind:
                    remaining[neighbour] = 0
                    pending.append(neighbour)
        across, down = right + 1 - left, bottom + 1 - top
        if area < 18 or min(across, down) < 2 or max(across, down) < 8:
            continue
        bounds = (left - 1, top - 1, right, bottom)
        blobs.append((area, CLASSES[kind], bounds))
    return sorted(blobs, key=lambda item: -item[0])


def opening_key(kind, box):
    # Store twice the centre to preserve half-pixel shifts without rounding.
    left, top, right, bottom = box
    return kind, left + right, top + bottom


def unmatched_openings(previous, current):
    """Match openings once by class and exact centre, regardless of area order."""
    by_center = {}
    for index, (_, kind, box) in enumerate(current):
        by_center.setdefault(opening_key(kind, box), []).append(index)
    matched = set()
    lost = []
    for _, kind, box in previous:
        matches = by_center.get(opening_key(kind, box), ())
        if len(matches) == 1 and matches[0] not in matched:
            matched.add(matches[0])
        else:
            lost.append(box)
    remaining = [
        (kind, box)
        for index, (_, kind, box) in enumerate(current)
        if index not in matched
    ]
    return lost, remaining


def supported_fragment(box, baseline, reference, refined):
    """Recover a faint door only where the original mask also saw part of it."""
    left, top, right, bottom = box
    width, height = right - left, bottom - top
    # Compact blobs near a wall junction can be the end of a window.
    # Require a clear span only when proposing a new door.
    if max(width, height) < 2 * min(width, height):
        return False
    # A broken line can resemble a miniature door. Compare both dimensions
    # to avoid rejecting a narrow door or a normal door in a thin wall.
    sizes = [
        sorted((x2 - x1, y2 - y1))
        for _, kind, (x1, y1, x2, y2) in baseline
        if kind == "door"
    ]
    if len(sizes) >= 3:
        typical = np.median(sizes, axis=0)
        if np.all(np.array(sorted((width, height))) * 2 < typical):
            return False
        # A fragment against a single wall can be a symbol in open space.
        # Look for wall pixels beyond both ends within one door span.
        reach = max(width, height, int(typical[1]))
        if width >= height:
            before = refined[top:bottom, max(0, left - reach) : left]
            after = refined[top:bottom, right : right + reach]
        else:
            before = refined[max(0, top - reach) : top, left:right]
            after = refined[bottom : bottom + reach, left:right]
        if not (np.any(before == 1) and np.any(after == 1)):
            return False
    if any(
        left < x2 and right > x1 and top < y2 and bottom > y1
        for _, _, (x1, y1, x2, y2) in baseline
    ):
        return False
    region = np.s_[top:bottom, left:right]
    detected = refined[region] == 3
    shared = detected & (reference[region] == 3)
    return np.count_nonzero(shared) >= 0.2 * np.count_nonzero(detected)


def confirmed_doors(additions, views):
    """Each view must support the same door with at most two pixels of edge drift."""
    supported = set(additions)
    for view in views:
        doors = [
            box
            for _, kind, box in opening_components(segmentation_mask(view))
            if kind == "door"
        ]
        for box in additions:
            matches = [
                other
                for other in doors
                if all(abs(a - b) <= 2 for a, b in zip(box, other, strict=True))
            ]
            if len(matches) == 1:
                doors.remove(matches[0])
            else:
                supported.discard(box)
    return supported


def refine_opening_interiors(reference, merged, repaired, baseline):
    """Use the new contour inside an existing frame without moving the jambs."""
    for _, kind, (left, top, right, bottom) in baseline:
        region = np.s_[top:bottom, left:right]
        label = CLASSES.index(kind)
        old = reference[region] == label
        patch = merged[region] == label
        if np.count_nonzero(old & patch) < 0.7 * np.count_nonzero(old):
            continue
        # Anchor all four bounds, even for a diagonal or one-pixel jamb.
        for edge in (0, -1):
            if not patch[edge].any():
                patch[edge] = old[edge]
            if not patch[:, edge].any():
                patch[:, edge] = old[:, edge]
        target = repaired[region]
        target[(target == label) & ~patch] = 0
        target[patch & (target < 2)] = label


def _guard_openings(original, mirrored, reference):
    """Keep each existing opening. New doors require both views at the same place."""
    merged = segmentation_mask(0.7 * original + 0.3 * mirrored)
    refined = merged.copy()
    baseline = opening_components(reference)
    candidate = opening_components(refined)
    restore, extra = unmatched_openings(baseline, candidate)
    # A shift, split or merge is ambiguous. Restore the affected regions
    # while keeping unrelated improvements, including wall refinements.
    additions = [
        box
        for kind, box in extra
        if kind == "door" and supported_fragment(box, baseline, reference, refined)
    ]
    supported = confirmed_doors(additions, (original, mirrored)) if additions else set()
    restore.extend(box for kind, box in extra if kind != "door" or box not in supported)

    for left, top, right, bottom in restore:
        region = np.s_[max(0, top - 1) : bottom + 1, max(0, left - 1) : right + 1]
        refined[region] = reference[region]
    # A repair can join neighbouring components. Check all openings again.
    if restore:
        adjusted = refined.copy()
        refine_opening_interiors(reference, merged, adjusted, baseline)
        if valid_refinement(reference, adjusted, baseline, supported):
            return adjusted
    if valid_refinement(reference, refined, baseline, supported):
        return refined
    return reference


def valid_refinement(reference, refined, baseline, supported):
    lost, extra = unmatched_openings(baseline, opening_components(refined))
    if lost or any(kind != "door" or box not in supported for kind, box in extra):
        return False

    # A large change in even one class can hide a lost entrance in a good
    # overall mask. Keep the complete reference in that case.
    for kind in (1, 2, 3):
        before = reference == kind
        after = refined == kind
        if before.any() and np.count_nonzero(before & after) < 0.8 * np.count_nonzero(
            before | after
        ):
            return False
    return True


def _window_spans(ink):
    """Find two thin, detached strokes between solid wall ends."""
    for vertical, view in enumerate((ink, ink.T)):
        # Group consecutive runs with the same endpoints into one stroke.
        edges = np.diff(np.pad(view.view(np.int8), ((0, 0), (1, 1))), axis=1)
        rows, starts = np.nonzero(edges == 1)
        ends = np.nonzero(edges == -1)[1]
        strokes = {}
        for i in np.flatnonzero(ends - starts >= 12):
            y = int(rows[i])
            strips = strokes.setdefault((int(starts[i]), int(ends[i])), [])
            if strips and strips[-1][1] == y:
                strips[-1][1] = y + 1
            else:
                strips.append([y, y + 1])

        for (left, right), strips in strokes.items():
            for (top, first), (second, bottom) in pairwise(strips):
                depth = bottom - top
                if not 4 <= depth <= 24 or right - left < 1.5 * depth:
                    continue
                if abs((first - top) - (bottom - second)) > 1:
                    continue
                if 2 * (second - first) < depth or view[first:second, left:right].any():
                    continue
                # A blank jamb gap followed by a solid cross section on each
                # side rules out text, continuous double walls and door arcs.
                before = view[top:bottom, max(0, left - depth) : left]
                after = view[top:bottom, right : right + depth]
                if not before.size or not after.size:
                    continue
                if before[:, -1].any() or after[:, 0].any():
                    continue
                if min(before.sum(axis=0).max(), after.sum(axis=0).max()) < 0.7 * depth:
                    continue
                if vertical:
                    yield depth, (top, left, bottom, right)
                else:
                    yield depth, (left, top, right, bottom)


def recover_windows(mask, tensor):
    """Use windows already found on this drawing as examples of its symbols."""
    # Work at model resolution. The normalized RGB threshold is about 144/255.
    red, green, blue = tensor[0]
    ink = red + green + blue < 1.5
    anchors = []
    candidates = []
    for depth, box in _window_spans(ink):
        left, top, right, bottom = box
        region = mask[top:bottom, left:right]
        if np.mean(region == 2) >= 0.6:
            anchors.append(depth)
        else:
            candidates.append((depth, box))

    if not anchors or not candidates:
        return mask
    result = mask.copy()
    for depth, (left, top, right, bottom) in candidates:
        support = sum(abs(d - depth) <= 2 for d in anchors)
        if not support:
            continue
        patch = result[max(0, top - 2) : bottom + 2, max(0, left - 2) : right + 2]
        if np.any(patch == 2):
            continue  # Never join or shift existing windows.
        door = patch == 3
        if door.any():
            # A conflicting door needs two examples and must be isolated
            # inside the symbol. Never cut a neighbouring opening in half.
            if support < 2 or door[[0, -1], :].any() or door[:, [0, -1]].any():
                continue
            if np.mean(result[top:bottom, left:right] == 3) < 0.5:
                continue
            if len(opening_components(patch)) != 1:
                continue
            patch[door] = 0
        result[top:bottom, left:right] = 2
    return result


def refined_mask(original, mirrored, reference, *, tensor=None):
    guarded = _guard_openings(original, mirrored, reference)
    return recover_windows(guarded, tensor) if tensor is not None else guarded


def checked_logits(result, height, width):
    if (
        result.shape != (1, len(CLASSES), height, width)
        or not np.isfinite(result).all()
    ):
        raise ValueError(
            f"Expected finite segmentation logits with shape [1, 4, {height}, {width}]"
        )
    return result[0]


def predict(ort, model, image):
    session = cpu_session(ort, model)
    height, width = session.get_inputs()[0].shape[2:]
    return predict_tensor(session, image_tensor(image, width, height))


def predict_tensor(session, tensor, *, recover=True):
    """Reuse an existing CPU session when scoring multiple plans."""
    input_info = session.get_inputs()[0]
    height, width = input_info.shape[2:]
    outputs = session.run(None, {input_info.name: tensor})
    original = checked_logits(outputs[0], height, width)
    if len(outputs) != 2 or session.get_outputs()[1].name != REFERENCE_OUTPUT:
        return segmentation_mask(original)
    reference = checked_logits(outputs[1], height, width)

    flipped = session.run(
        [session.get_outputs()[0].name], {input_info.name: tensor[:, :, :, ::-1]}
    )
    mirrored = checked_logits(flipped[0], height, width)[:, :, ::-1]
    return refined_mask(
        original,
        mirrored,
        segmentation_mask(reference),
        tensor=tensor if recover else None,
    )


def main():
    import onnxruntime as ort

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", help="Path to structure.onnx or LayoutLens.onnx")
    parser.add_argument("source", help="Floor plan image to segment")
    parser.add_argument("output", help="Destination for the transparent PNG mask")
    parser.add_argument(
        "--device",
        choices=["auto", "cpu"],
        help="Legacy option. Both choices use the CPU.",
    )
    args = parser.parse_args()
    if not Path(args.model).is_file():
        parser.error(
            f"Model not found: {args.model}. Supply an ONNX file or follow the "
            "base model export instructions in the README."
        )
    if not Path(args.source).is_file():
        parser.error(f"Floor plan image not found: {args.source}")
    output = Path(args.output)
    if output.resolve() in {Path(args.source).resolve(), Path(args.model).resolve()}:
        parser.error("Choose a PNG output path distinct from the model and input image")
    classes = predict(ort, args.model, read_image(args.source))
    output.parent.mkdir(parents=True, exist_ok=True)
    mask = Image.fromarray(classes).convert("P")
    mask.putpalette([channel for color in PALETTE for channel in color])
    mask.save(output, format="PNG", transparency=0)
    print(json.dumps({"provider": CPU}))


if __name__ == "__main__":
    main()

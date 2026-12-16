"""Optional ONNX worker. Runs with a separate Python when the server uses an unsupported version."""

import argparse
import json
from collections import deque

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
        raise RuntimeError("本地户型识别需要 CPU 推理后端")
    inputs = session.get_inputs()
    if len(inputs) != 1 or inputs[0].type != "tensor(float)":
        raise ValueError("模型需要一个 float32 RGB 输入")
    shape = inputs[0].shape
    if len(shape) != 4 or shape[:2] != [1, 3]:
        raise ValueError("模型需要固定尺寸的 1×3×H×W 输入")
    height, width = shape[2:]
    if not all(isinstance(n, int) and 128 <= n <= 1024 for n in (height, width)):
        raise ValueError("模型输入尺寸应介于 128 和 1024 之间")
    return session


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


def refined_mask(original, mirrored, reference):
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


def checked_logits(result, height, width):
    if (
        result.shape != (1, len(CLASSES), height, width)
        or not np.isfinite(result).all()
    ):
        raise ValueError("模型需要输出与输入对齐的墙、窗、门分割 logits")
    return result[0]


def predict(ort, model, image):
    session = cpu_session(ort, model)
    input_info = session.get_inputs()[0]
    height, width = input_info.shape[2:]
    tensor = image_tensor(image, width, height)
    outputs = session.run(None, {input_info.name: tensor})
    original = checked_logits(outputs[0], height, width)
    if len(outputs) != 2 or session.get_outputs()[1].name != REFERENCE_OUTPUT:
        return segmentation_mask(original)
    reference = checked_logits(outputs[1], height, width)

    flipped = session.run(
        [session.get_outputs()[0].name], {input_info.name: tensor[:, :, :, ::-1]}
    )
    mirrored = checked_logits(flipped[0], height, width)[:, :, ::-1]
    return refined_mask(original, mirrored, segmentation_mask(reference))


def main():
    import onnxruntime as ort

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model")
    parser.add_argument("source")
    parser.add_argument("output")
    parser.add_argument(
        "--device", choices=["auto", "cpu"], help="兼容旧命令，识别始终使用 CPU"
    )
    args = parser.parse_args()
    with Image.open(args.source) as source:
        classes = predict(ort, args.model, source.convert("RGB"))
    mask = Image.fromarray(classes).convert("P")
    mask.putpalette([channel for color in PALETTE for channel in color])
    mask.save(args.output, transparency=0)
    print(json.dumps({"provider": CPU}))


if __name__ == "__main__":
    main()

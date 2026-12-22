# Adapted from LayoutSculpt for standalone use in LayoutLens.
"""Segment a floor plan into walls, windows and doors with ONNX Runtime."""

import argparse
import json
import sys
import warnings
from collections import deque
from contextlib import contextmanager, redirect_stdout
from itertools import pairwise
from pathlib import Path

import numpy as np
from PIL import Image

CLASSES = ("background", "wall", "window", "door")
PALETTE = [(0, 0, 0), (21, 144, 104), (27, 118, 209), (177, 62, 182)]
CPU = "CPUExecutionProvider"
CUDA = "CUDAExecutionProvider"
COREML = "CoreMLExecutionProvider"
GPU_PROVIDERS = {"cuda": CUDA, "coreml": COREML}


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


class DeviceError(RuntimeError):
    """The requested execution provider could not load or run the model."""


def add_device_argument(parser, default="auto"):
    parser.add_argument(
        "--device",
        choices=["auto", *GPU_PROVIDERS, "cpu"],
        default=default,
        help="Auto tries CUDA, Core ML, then CPU (default: %(default)s).",
    )


@contextmanager
def device_diagnostics(parser):
    # Keep ONNX Runtime's driver messages out of the CLI's JSON output.
    with redirect_stdout(sys.stderr):
        try:
            yield
        except DeviceError as exc:
            parser.error(str(exc))


def _open_session(ort, model, provider):
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    providers = [CPU]
    if provider == CUDA:
        ort.preload_dlls()
        providers.insert(0, CUDA)
    elif provider == COREML:
        settings = {"ModelFormat": "MLProgram", "MLComputeUnits": "CPUAndGPU"}
        providers.insert(0, (COREML, settings))

    session = ort.InferenceSession(
        model, sess_options=options, providers=providers, enable_fallback=False
    )
    session.disable_fallback()
    # A runtime can advertise CUDA but register only CPU if driver loading fails.
    active = session.get_providers()
    expected = [CPU] if provider == CPU else [provider, CPU]
    if active != expected:
        raise DeviceError(f"Failed to activate {provider}. Got {active}")
    return session


def _select_session(ort, model, device):
    if device == "cpu":
        return _open_session(ort, model, CPU)
    if device != "auto" and device not in GPU_PROVIDERS:
        raise ValueError(f"Unknown inference device: {device}")
    available = ort.get_available_providers()
    if device != "auto":
        provider = GPU_PROVIDERS[device]
        if provider not in available:
            hint = (
                "Install onnxruntime-gpu with compatible NVIDIA drivers."
                if provider == CUDA
                else "Use a Core ML build of onnxruntime on macOS."
            )
            raise DeviceError(f"{provider} is unavailable. {hint}")
        try:
            return _open_session(ort, model, provider)
        except Exception as exc:
            raise DeviceError(f"Could not start {provider}: {exc}") from exc

    for provider in GPU_PROVIDERS.values():
        if provider not in available:
            continue
        try:
            return _open_session(ort, model, provider)
        except Exception as exc:  # noqa: BLE001 - provider-specific driver errors
            warnings.warn(f"Skipping {provider}: {exc}", RuntimeWarning)
    return _open_session(ort, model, CPU)


def _input_size(session):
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
    return width, height


def cpu_session(ort, model):
    session = _open_session(ort, model, CPU)
    _input_size(session)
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


def refined_mask(original, mirrored, *, tensor=None):
    merged = segmentation_mask(0.7 * original + 0.3 * mirrored)
    return recover_windows(merged, tensor) if tensor is not None else merged


def checked_logits(result, height, width):
    if (
        result.shape != (1, len(CLASSES), height, width)
        or not np.isfinite(result).all()
    ):
        raise ValueError(
            f"Expected finite segmentation logits with shape [1, 4, {height}, {width}]"
        )
    return result[0]


class Predictor:
    """Reuse a model session across floor plans."""

    def __init__(self, ort, model, device="auto"):
        self._ort = ort
        self._model = model
        self._auto = device == "auto"
        self.session = _select_session(ort, model, device)
        self.size = _input_size(self.session)

    @property
    def provider(self):
        return self.session.get_providers()[0]

    def predict(self, image):
        return self.predict_tensor(image_tensor(image, *self.size))

    def predict_tensor(self, tensor, *, recover=True):
        try:
            return predict_tensor(self.session, tensor, recover=recover)
        except DeviceError as exc:
            if not self._auto:
                raise
            # Retry both views together so they use the same execution provider.
            warnings.warn(f"{exc}. Retrying on CPU.", RuntimeWarning)
            self.session = cpu_session(self._ort, self._model)
            return predict_tensor(self.session, tensor, recover=recover)


def predict(ort, model, image, device="auto"):
    return Predictor(ort, model, device).predict(image)


def _run(session, outputs, feed):
    try:
        return session.run(outputs, feed)
    except Exception as exc:
        provider = session.get_providers()[0]
        if provider == CPU:
            raise
        raise DeviceError(f"{provider} inference failed: {exc}") from exc


def predict_tensor(session, tensor, *, recover=True):
    """Segment a normalized tensor with an existing ONNX Runtime session."""
    input_info = session.get_inputs()[0]
    height, width = input_info.shape[2:]
    # v0.1.0 also exposes a reference head. Only request the fitted logits.
    outputs = [session.get_outputs()[0].name]
    forward = _run(session, outputs, {input_info.name: tensor})
    original = checked_logits(forward[0], height, width)
    flipped = _run(session, outputs, {input_info.name: tensor[:, :, :, ::-1]})
    mirrored = checked_logits(flipped[0], height, width)[:, :, ::-1]
    return refined_mask(original, mirrored, tensor=tensor if recover else None)


def main():
    import onnxruntime as ort

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", help="Path to structure.onnx or LayoutLens.onnx")
    parser.add_argument("source", help="Floor plan image to segment")
    parser.add_argument("output", help="Destination for the transparent PNG mask")
    add_device_argument(parser)
    args = parser.parse_args()
    if not Path(args.model).is_file():
        parser.error(
            f"Model not found: {args.model}. Download LayoutLens.onnx using the "
            "quick start in README.md or export the base model using TRAINING.md."
        )
    if not Path(args.source).is_file():
        parser.error(f"Floor plan image not found: {args.source}")
    output = Path(args.output)
    if output.resolve() in {Path(args.source).resolve(), Path(args.model).resolve()}:
        parser.error("Choose a PNG output path distinct from the model and input image")
    image = read_image(args.source)
    with device_diagnostics(parser):
        predictor = Predictor(ort, args.model, args.device)
        classes = predictor.predict(image)
    output.parent.mkdir(parents=True, exist_ok=True)
    mask = Image.fromarray(classes).convert("P")
    mask.putpalette([channel for color in PALETTE for channel in color])
    mask.save(output, format="PNG", transparency=0)
    print(json.dumps({"provider": predictor.provider}))


if __name__ == "__main__":
    main()

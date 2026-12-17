"""Optional CPU salient-object mask for turntable furniture.

BiRefNet-general-lite keeps thin legs on a 1024 input. The weight is the MIT
ONNX published with rembg, from ZhengPeng7/BiRefNet. The 320px U2-Netp file is
only used when that lite weight is absent.
"""

import os
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(os.getenv("STUDIO_DATA_DIR", Path(__file__).resolve().parents[2] / "data")) / "furniture-model"
MODELS = (
    ("birefnet", ROOT / "birefnet-lite.onnx", 1024),
    ("u2net", ROOT / "foreground.onnx", 320),
)


def segment_foreground(rgb, *, reuse=True):
    """Return a 0/1 mask the same size as rgb, or None when no model is present."""
    choice = next((item for item in MODELS if item[1].is_file()), None)
    if choice is None:
        return None
    kind, path, size = choice
    # A single photo needs the memory back for the 3D encoder immediately.
    session = _cached_load(path) if reuse else _load(path, reuse=False)
    if session is None:
        return None
    height, width = rgb.shape[:2]
    resized = cv2.resize(rgb, (size, size), interpolation=cv2.INTER_AREA)
    image = resized.astype(np.float32) / 255
    mean = np.array([0.485, 0.456, 0.406], np.float32)
    std = np.array([0.229, 0.224, 0.225], np.float32)
    tensor = ((image - mean) / std).transpose(2, 0, 1)[None]
    prediction = session.run(None, {session.get_inputs()[0].name: tensor})[0][0, 0]
    if kind == "birefnet":
        prediction = 1 / (1 + np.exp(-np.clip(prediction, -40, 40)))
        full = cv2.resize(prediction, (width, height), interpolation=cv2.INTER_LINEAR)
        return (full >= 0.5).astype("uint8")
    span = float(prediction.max() - prediction.min())
    prediction = (prediction - prediction.min()) / max(span, 1e-6)
    full = cv2.resize(prediction, (width, height), interpolation=cv2.INTER_LINEAR)
    return (full >= 0.45).astype("uint8")


def _load(path, *, reuse=True):
    try:
        import onnxruntime as ort
    except ImportError:
        return None

    options = ort.SessionOptions()
    options.intra_op_num_threads = 4
    options.inter_op_num_threads = 1
    options.enable_cpu_mem_arena = reuse
    return ort.InferenceSession(
        str(path), sess_options=options, providers=["CPUExecutionProvider"]
    )


_cached_load = lru_cache(maxsize=1)(_load)

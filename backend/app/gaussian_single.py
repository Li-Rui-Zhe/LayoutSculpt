"""Single furniture photo → TripoSR field → coloured mesh and oriented splats."""

import sys
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps
from scipy import ndimage
from scipy.spatial import ConvexHull, QhullError
from scipy.spatial.transform import Rotation
from skimage.measure import marching_cubes

if __package__:
    from .furniture_segmentation import ROOT, segment_foreground
    from .gaussian_reconstruction import color_foreground, encode
else:
    from furniture_segmentation import ROOT, segment_foreground
    from gaussian_reconstruction import color_foreground, encode


RADIUS = 0.87
LEVEL = 25.0
CHUNK = 32768


def report(stage, completed=0, total=0):
    # The parent reads only stage names and counts from this worker's stdout.
    print(stage, completed, total, flush=True)


def read_photo(path):
    with Image.open(path, formats=("PNG", "JPEG", "WEBP")) as image:
        if (
            min(image.size) < 48
            or max(image.size) > 16384
            or image.width * image.height > 36_000_000
        ):
            raise ValueError("图片尺寸无效")
        image.thumbnail((1536, 1536), Image.Resampling.LANCZOS)
        return np.asarray(ImageOps.exif_transpose(image).convert("RGBA"))


def prepare_image(path):
    try:
        rgba = read_photo(path)
    except (OSError, Image.DecompressionBombError) as exc:
        raise ValueError("无法读取照片") from exc
    rgb, alpha = rgba[:, :, :3].copy(), rgba[:, :, 3]
    if (alpha < 64).mean() > 0.03:
        mask = alpha >= 128
    else:
        # Catalogue photos often have a clean studio background. Keep fine
        # details from the original pixels when that silhouette is reliable.
        mask = color_foreground(rgb, alpha)
        border = np.concatenate((rgb[0], rgb[-1], rgb[:, 0], rgb[:, -1]))
        low, high = np.percentile(border, [2, 98], axis=0)
        uniform = (high - low).max() < 12
        if uniform and not mask.any():
            raise ValueError("没有可辨认的家具轮廓")
        if not uniform or not 0.08 < mask.mean() < 0.94:
            report("segment")
            predicted = segment_foreground(rgb, reuse=False)
            if predicted is not None:
                mask = predicted
            elif not uniform:
                raise ValueError("需要纯色背景")
    # Keep separated feet and rails but discard speckles far from the object.
    labels, count = ndimage.label(mask, np.ones((3, 3)))
    if not count:
        raise ValueError("没有主体")
    areas = np.bincount(labels.ravel())
    areas[0] = 0
    mask = areas[labels] >= max(10, areas.max() * 0.001)
    if not 0.01 < mask.mean() < 0.98:
        raise ValueError("无法分离主体")
    x, y, w, h = cv2.boundingRect(mask.astype(np.uint8))
    if min(w, h) < 32:
        raise ValueError("主体太小")
    # TripoSR expects a centred subject on neutral grey at 85% occupancy.
    size = round(max(w, h) / 0.85)
    canvas = np.full((size, size, 3), 128, np.uint8)
    left, top = (size - w) // 2, (size - h) // 2
    rgb[~mask] = 128
    canvas[top : top + h, left : left + w] = rgb[y : y + h, x : x + w]
    image = cv2.resize(canvas, (512, 512), interpolation=cv2.INTER_AREA)
    return np.ascontiguousarray(image.transpose(2, 0, 1)[None], np.float32) / 255


def load_graph(name):
    options = ort.SessionOptions()
    options.intra_op_num_threads = 4
    options.inter_op_num_threads = 1
    options.enable_cpu_mem_arena = False
    if name == "triplane.onnx":
        # The large encoder is only evaluated once in this worker.
        options.add_session_config_entry("session.disable_prepacking", "1")
    return ort.InferenceSession(
        str(ROOT / name), sess_options=options, providers=["CPUExecutionProvider"]
    )


def extract_surface(query):
    # Evaluate a coarse field first. Refine only the band around its isosurface.
    report("coarse")
    side = 65
    grid = np.indices((side,) * 3, dtype=np.float32).reshape(3, -1).T
    density = query(grid * (2 * RADIUS / (side - 1)) - RADIUS, "density")
    field = density.reshape((side,) * 3)
    if not np.isfinite(field).all() or field.max() <= LEVEL:
        raise ValueError("未找到有效表面")
    inside = field > LEVEL
    band = ndimage.maximum_filter(inside, 3) ^ ndimage.minimum_filter(inside, 3)
    resolution = 4 * (side - 1) + 1
    step = 2 * RADIUS / (resolution - 1)
    fine = ndimage.zoom(field, resolution / side, order=1)
    indices = np.nonzero(ndimage.zoom(band, resolution / side, order=0))
    points = np.column_stack(indices).astype(np.float32) * step - RADIUS
    fine[indices] = query(points, "density", refine=True).ravel()
    report("mesh")
    # Suppress floating fragments without erasing thin legs.
    labels, count = ndimage.label(fine > LEVEL, np.ones((3, 3, 3)))
    if not count:
        raise ValueError("没有可用物体")
    sizes = np.bincount(labels.ravel())
    sizes[0] = 0
    small = sizes < max(24, sizes.max() * 0.002)
    small[0] = False
    fine[small[labels]] = 0
    vertices, faces, normals, _ = marching_cubes(
        np.log(np.maximum(fine, 1e-6)), np.log(LEVEL), gradient_direction="ascent"
    )
    if not 500 <= len(vertices) <= 500_000:
        raise ValueError("表面复杂度无效")
    points = vertices * step - RADIUS
    report("color")
    colors = query(points, "color")
    if not np.isfinite(colors).all():
        raise ValueError("颜色无效")
    # TripoSR is Z-up. Rotate the camera-facing +X axis to Three.js +Z.
    return (
        points[:, [1, 2, 0]],
        normals[:, [1, 2, 0]],
        (colors * 255).clip(0, 255).astype(np.uint8),
        faces.astype("<u4"),
        step,
    )


def level_furniture(points, normals):
    """Use broad supporting planes, favouring ones parallel to seats and tops."""
    try:
        hull = ConvexHull(points)
    except QhullError:
        return points, normals
    bottom = hull.equations[:, 1] < -0.92
    if not bottom.any():
        return points, normals
    candidates = -hull.equations[bottom, :3]
    a, b, c = points[hull.simplices[bottom]].transpose(1, 0, 2)
    areas = np.linalg.norm(np.cross(b - a, c - a), axis=1)
    horizontal = normals[np.abs(normals[:, 1]) > 0.92]
    if len(horizontal) < len(normals) * 0.03:
        return points, normals
    up = np.median(horizontal * np.sign(horizontal[:, 1:2]), axis=0)
    up /= np.linalg.norm(up)
    score = areas * np.exp(45 * (candidates @ up - 1))
    support = candidates[score.argmax()]
    if np.dot(support, up) < 0.98:
        return points, normals
    rotation, _ = Rotation.align_vectors([0, 1, 0], support)
    return rotation.apply(points), rotation.apply(normals)


def reconstruct(root):
    cv2.setNumThreads(1)
    image = prepare_image(root / "input.frame")
    report("load")
    encoder = load_graph("triplane.onnx")
    report("shape")
    planes = encoder.run(None, {"image": image})[0]
    del encoder
    decoder = load_graph("nerf.onnx")

    def query(points, output, *, refine=False):
        result = np.empty((len(points), 1 if output == "density" else 3), np.float32)
        for start in range(0, len(points), CHUNK):
            if refine:
                report("detail", start, len(points))
            batch = points[start : start + CHUNK]
            result[start : start + CHUNK] = decoder.run(
                [output], {"triplane": planes, "xyz": batch}
            )[0]
        return result

    points, normals, colors, faces, step = extract_surface(query)
    report("finish")
    points, normals = level_furniture(points, normals)
    (root / "result.splat").write_bytes(encode(points, normals, colors, 1 / step))
    faces.tofile(root / "faces.bin")


if __name__ == "__main__":
    try:
        reconstruct(Path(sys.argv[1]))
    except ValueError as exc:
        (Path(sys.argv[1]) / "failure.txt").write_text(str(exc), encoding="utf-8")
        sys.exit(2)

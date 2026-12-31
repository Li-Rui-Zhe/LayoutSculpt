"""CPU turntable reconstruction. Runs in a disposable process for native COLMAP calls."""

import math
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
from scipy import ndimage
from scipy.spatial import Delaunay, QhullError

try:
    from .furniture_segmentation import segment_foreground
except ImportError:  # the reconstruction worker is launched as a script
    from furniture_segmentation import segment_foreground


def color_foreground(rgb, alpha):
    if (alpha < 64).mean() > 0.03:
        return (alpha >= 128).astype("uint8")
    edges = np.concatenate((rgb[0], rgb[-1], rgb[:, 0], rgb[:, -1]))
    background = np.median(edges, axis=0).astype(np.int16)
    return (np.max(abs(rgb.astype(np.int16) - background), axis=2) > 31).astype("uint8")


def largest_subject(foreground):
    if foreground is None:
        return None
    binary = foreground.astype("uint8")
    if binary.max() > 1:
        binary = (binary > 127).astype("uint8")
    count, labels, stats, _ = cv2.connectedComponentsWithStats(binary, connectivity=8)
    if count < 2:
        return None
    largest = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
    mask = (labels == largest).astype("uint8")
    if not 0.025 < float(mask.mean()) < 0.88:
        return None
    return mask


def touches_border(mask):
    return bool(
        mask[0].any() or mask[-1].any() or mask[:, 0].any() or mask[:, -1].any()
    )


def select_foreground(color, model):
    """Use the segmentation mask only when background colour reaches the frame."""
    if model is None:
        return color
    if color is None or (touches_border(color) and not touches_border(model)):
        return model
    return color


def prepare_views(root):
    images = root / "images"
    images.mkdir()
    masks = root / "masks"
    masks.mkdir()
    views = {}
    cropped = 0
    for source in sorted((root / "inputs").iterdir()):
        with Image.open(source) as photo:
            if photo.format not in {"JPEG", "PNG", "WEBP"} or max(photo.size) > 1440:
                raise ValueError("Unsupported orbit frame")
            rgba = np.asarray(photo.convert("RGBA"))
        rgb = rgba[:, :, :3].copy()
        alpha = rgba[:, :, 3]
        color = largest_subject(color_foreground(rgb, alpha))
        # The 1024 model is only worth the CPU time when a flat-colour cut fails.
        model = None
        if color is None or touches_border(color):
            model = largest_subject(segment_foreground(rgb))
        mask = select_foreground(color, model)
        if mask is None:
            raise ValueError("No furniture detected")
        cropped += int(touches_border(mask))
        name = source.stem + ".png"
        stored = rgb.copy()
        if (alpha < 64).mean() > 0.03:
            stored[alpha < 128] = 255
        elif model is not None and mask is not color:
            stored[mask == 0] = 255
        Image.fromarray(stored).save(images / name, compress_level=1)
        Image.fromarray(mask * 255, mode="L").save(masks / f"{name}.png")
        views[name] = (rgb, mask)
    if cropped > len(views) / 4:
        raise ValueError("Subject touches the edge of multiple orbit frames")
    return views


def solve_cameras(root, views):
    import pycolmap

    database = str(root / "features.db")
    images, models = str(root / "images"), root / "cameras"
    models.mkdir()
    extraction = pycolmap.SiftExtractionOptions()
    extraction.num_threads = 4
    extraction.max_image_size = 1050
    extraction.max_num_features = 3200
    extraction.use_gpu = False
    if len({mask.shape for _, mask in views.values()}) != 1:
        raise ValueError("Inconsistent orbit frame dimensions")
    reader = pycolmap.ImageReaderOptions()
    reader.camera_model = "SIMPLE_PINHOLE"
    mask_root = root / "masks"
    if mask_root.exists():
        reader.mask_path = str(mask_root)
    pycolmap.extract_features(
        database,
        images,
        camera_mode=pycolmap.CameraMode.SINGLE,
        camera_model="SIMPLE_PINHOLE",
        reader_options=reader,
        sift_options=extraction,
        device=pycolmap.Device.cpu,
    )
    matching = pycolmap.SiftMatchingOptions()
    matching.num_threads = 4
    matching.use_gpu = False
    pycolmap.match_exhaustive(
        database, sift_options=matching, device=pycolmap.Device.cpu
    )
    options = pycolmap.IncrementalPipelineOptions()
    options.num_threads = 4
    options.ba_use_gpu = False
    options.min_model_size = 8
    reconstructions = pycolmap.incremental_mapping(
        database, images, str(models), options=options
    )
    model = max(
        reconstructions.values(), key=lambda m: m.num_reg_images(), default=None
    )
    if (
        model is None
        or model.num_reg_images() < max(8, math.ceil(0.85 * len(views)))
        or model.num_points3D() < 80
        or model.compute_mean_reprojection_error() > 2
    ):
        raise ValueError("Too few orbit views could be aligned")
    return model


def unit(vector):
    return vector / max(np.linalg.norm(vector), 1e-12)


def check_capture_order(photo_names, image_names, local_forward, camera_angles):
    """Look for repeated camera headings in a capture ordered around one turn."""
    names = sorted(photo_names)
    half = len(names) // 2
    by_name = dict(zip(image_names, local_forward))
    # Keep the original capture slots even when some photos did not register.
    opposite_cosines = [
        by_name[a] @ by_name[b]
        for a, b in zip(names[:half], names[half:])
        if a in by_name and b in by_name
    ]
    if len(opposite_cosines) < 3 or np.median(opposite_cosines) <= math.cos(
        math.pi / 4
    ):
        return

    # An unevenly paced orbit can still complete a single signed turn. When
    # looking almost straight down, use camera positions to resolve the turn.
    angles = camera_angles
    if np.min(np.hypot(local_forward[:, 0], local_forward[:, 2])) >= 0.25:
        angles = np.arctan2(local_forward[:, 0], local_forward[:, 2])
    deltas = np.diff(angles, append=angles[0])
    steps = np.arctan2(np.sin(deltas), np.cos(deltas))
    # Across a half-turn gap the direction of travel is ambiguous.
    if np.max(np.abs(steps)) >= np.deg2rad(170):
        return
    if round(abs(steps.sum()) / math.tau) != 1:
        raise ValueError("Repeated camera headings prevent reliable full orbit reconstruction")


def object_coordinates(model, images, photo_names):
    """Fit an upright coordinate frame to the orbit and leave room for untextured extremities."""
    centers = np.array([i.projection_center() for i in images])
    matrices = np.array([i.cam_from_world().matrix() for i in images])
    up = np.linalg.svd(centers - centers.mean(axis=0), full_matrices=False)[2][-1]
    if up @ (-matrices[:, 1, :3].mean(axis=0)) < 0:
        up = -up
    right = unit(matrices[0, 0, :3] - up * (matrices[0, 0, :3] @ up))
    axes = np.column_stack((right, up, np.cross(right, up)))
    points = np.array([p.xyz for p in model.points3D.values() if p.error < 3])
    if len(points) < 80:
        raise ValueError("Too few valid feature points")
    lo, hi = np.quantile(points @ axes, [0.005, 0.995], axis=0)
    center = axes @ ((lo + hi) / 2)
    size = float(max(hi - lo) * 1.5)
    local_cameras = (centers - center) @ axes
    camera_angles = np.arctan2(local_cameras[:, 0], local_cameras[:, 2])
    check_capture_order(
        photo_names, [i.name for i in images], matrices[:, 2, :3] @ axes, camera_angles
    )
    angles = np.sort(camera_angles)
    if size <= 0 or max(np.diff(angles, append=angles[0] + 2 * np.pi)) > np.deg2rad(85):
        raise ValueError("Missing camera views on one side")
    return center, axes, size


def observed_depth(image, model, width, height, scale, recess):
    """Only short, locally consistent triangles of measured features give free-space evidence."""
    coords, depths = [], []
    camera = image.cam_from_world().matrix()
    for point in image.points2D:
        if not point.has_point3D():
            continue
        feature = model.points3D[point.point3D_id]
        if feature.error > 1.5 or feature.track.length() < (2 if recess else 3):
            continue
        coords.append(point.xy)
        depths.append((camera[2, :3] @ feature.xyz + camera[2, 3]) / scale)
    field = np.zeros((height, width), dtype=np.float32)
    if len(coords) < 12:
        return field
    pixels, depths = np.array(coords), np.asarray(depths)
    try:
        triangles = Delaunay(pixels).simplices
    except QhullError:
        return field
    xy = pixels[triangles]
    valid = (
        np.linalg.norm(xy - np.roll(xy, 1, axis=1), axis=2).max(axis=1)
        < max(width, height) * (0.13 if recess else 0.09)
    ) & (np.ptp(depths[triangles], axis=1) < (0.13 if recess else 0.06))
    # In the recess pass, interpolate inverse depth across each supported perspective triangle.
    triangles = triangles[valid]
    if not len(triangles):
        return field
    if recess:
        labels = np.full(field.shape, -1, np.int32)
        uv = pixels[triangles] - 0.5
        matrices = np.concatenate((uv, np.ones((*uv.shape[:2], 1))), axis=2)
        good = np.abs(np.linalg.det(matrices)) > 1e-6
        triangles, uv, matrices = triangles[good], uv[good], matrices[good]
        if not len(uv):
            return field
        coefficients = np.linalg.solve(matrices, (1 / depths[triangles])[:, :, None])[
            :, :, 0
        ]
        for i, polygon in enumerate(np.rint(uv).astype(np.int32)):
            cv2.fillConvexPoly(labels, polygon, i)
        y, x = np.nonzero(labels >= 0)
        a, b, c = coefficients[labels[y, x]].T
        # Clamp extrapolation at rasterized edges to the three measured depths.
        samples = depths[triangles]
        ids = labels[y, x]
        field[y, x] = np.clip(
            1 / np.maximum(1e-8, a * x + b * y + c),
            samples.min(axis=1)[ids],
            samples.max(axis=1)[ids],
        )
    else:
        for triangle in triangles:
            cv2.fillConvexPoly(
                field,
                np.rint(pixels[triangle] - 0.5).astype(np.int32),
                float(depths[triangle].min()),
            )
    return field


def calibrated_views(model, photos, strategy="default"):
    images = sorted(
        (model.image(i) for i in model.reg_image_ids()), key=lambda image: image.name
    )
    center, axes, size = object_coordinates(model, images, photos)
    views = []
    for image in images:
        rgb, mask = photos[image.name]
        pose = image.cam_from_world().matrix()
        rotation = pose[:, :3] @ axes
        translation = (pose[:, :3] @ center + pose[:, 3]) / size
        camera = model.cameras[image.camera_id]
        projection = camera.calibration_matrix() @ np.column_stack(
            (rotation, translation)
        )
        height, width = mask.shape
        depths = observed_depth(image, model, width, height, size, strategy == "recess")
        views.append(
            (
                projection,
                (image.projection_center() - center) @ axes / size,
                rgb,
                mask,
                depths,
            )
        )
    return views


def project(points, projection, shape):
    hom = points @ projection[:, :3].T + projection[:, 3]
    z = hom[:, 2]
    # COLMAP uses (0.5, 0.5) for the centre of the first pixel.
    xy = np.floor(hom[:, :2] / np.maximum(z[:, None], 1e-8)).astype(np.int32)
    h, w = shape
    valid = (
        (z > 0) & (xy[:, 0] >= 0) & (xy[:, 1] >= 0) & (xy[:, 0] < w) & (xy[:, 1] < h)
    )
    return xy[:, 0].clip(0, w - 1), xy[:, 1].clip(0, h - 1), z, valid


def carve(indices, side, views, strategy):
    occupied = np.zeros(len(indices), dtype=bool)
    for start in range(0, len(indices), 32000):
        points = (indices[start : start + 32000] + 0.5) / side - 0.5
        misses = np.zeros(len(points), np.uint8)
        free = np.zeros_like(misses)
        for projection, _, _, mask, depths in views:
            x, y, z, valid = project(points, projection, mask.shape)
            misses += ~valid | (mask[y, x] == 0)
            free += valid & (
                z + (0.006 if strategy == "recess" else 0.014) < depths[y, x]
            )
        occupied[start : start + len(points)] = (
            misses <= len(views) // (10 if strategy == "structure" else 16)
        ) & (
            free
            < max(2, math.ceil(len(views) * (0.075 if strategy == "recess" else 0.12)))
        )
    return occupied


def surface(views, strategy="default"):
    coarse_side, factor = (52 if strategy == "default" else 62), 4
    cube = np.ones((coarse_side,) * 3, bool)
    coarse = carve(np.argwhere(cube), coarse_side, views, strategy).reshape(cube.shape)
    if not coarse.any() or any(
        np.take(coarse, [0, -1], axis=i).any() for i in range(3)
    ):
        raise ValueError("Incomplete furniture bounds")
    # Only subdivide a shell around the coarse hull, including thin features on both sides.
    inside = ndimage.binary_erosion(coarse, iterations=2)
    shell = ndimage.binary_dilation(coarse, iterations=2) & ~inside

    def enlarge(grid):
        return grid.repeat(factor, 0).repeat(factor, 1).repeat(factor, 2)

    solid = enlarge(inside)
    side = solid.shape[0]
    indices = np.argwhere(enlarge(shell))
    kept = indices[carve(indices, side, views, strategy)]
    solid[tuple(kept.T)] = True
    skin = np.argwhere(solid & ~ndimage.binary_erosion(solid))
    if len(skin) < 800:
        raise ValueError("Insufficient furniture surface coverage")
    smoothed = ndimage.gaussian_filter(solid.astype(np.float32), 1.6)
    normals = -np.column_stack([a[tuple(skin.T)] for a in np.gradient(smoothed)])
    normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-8)
    return (skin + 0.5) / side - 0.5, normals, side


def sample_colour(points, normals, side, views, strategy="default"):
    total = np.zeros((len(points), 3))
    weights = np.zeros(len(points))
    overlap = []
    for projection, eye, rgb, mask, _ in views:
        x, y, z, valid = project(points, projection, mask.shape)
        # Filter a low-resolution z-buffer to prevent painting through arms or chair legs.
        step = max(1, math.ceil(max(mask.shape) / 300))
        h, w = mask.shape
        seen = np.zeros((48, 48), bool)
        seen[y[valid] * 48 // h, x[valid] * 48 // w] = True
        reference = (
            cv2.resize(mask.astype(np.float32), (48, 48), interpolation=cv2.INTER_AREA)
            > 0.1
        )
        overlap.append(
            np.count_nonzero(seen & reference)
            / max(1, np.count_nonzero(seen | reference))
        )
        buffer = np.full((math.ceil(h / step), math.ceil(w / step)), np.inf, np.float32)
        np.minimum.at(buffer, (y[valid] // step, x[valid] // step), z[valid])
        nearest = cv2.erode(buffer, np.ones((3, 3), np.uint8))[y // step, x // step]
        ray = eye - points
        facing = np.sum(ray * normals, axis=1) / np.maximum(
            np.linalg.norm(ray, axis=1), 1e-8
        )
        weight = np.maximum(facing, 0.03) ** (22 if strategy == "texture" else 12) / (
            1 + (np.maximum(0, z - nearest) * side / 2) ** 4
        )
        weight *= valid & (mask[y, x] != 0)
        total += rgb[y, x] * weight[:, None]
        weights += weight
    if np.median(overlap) < 0.76:
        raise ValueError("Reconstructed surface does not match the orbit silhouettes")
    return (total / np.maximum(weights[:, None], 1e-30)).clip(0, 255).astype("uint8")


def encode(points, normals, colours, side):
    rows = np.zeros((len(points), 32), np.uint8)
    floats = rows[:, :24].view("<f4")
    floats[:, :3] = points
    floats[:, 3:] = np.array([0.78, 0.78, 0.43]) / side
    rows[:, 24:27] = colours
    rows[:, 27] = 246
    nx, ny, nz = normals.T
    q = np.column_stack((1 + nz, -ny, nx, np.zeros(len(points))))
    q[q[:, 0] < 1e-7] = [0, 1, 0, 0]
    q /= np.maximum(np.linalg.norm(q, axis=1, keepdims=True), 1e-8)
    rows[:, 28:] = np.rint(128 + 127 * q).clip(0, 255).astype(np.uint8)
    return rows.tobytes()


def reconstruct(root, strategy):
    cv2.setNumThreads(1)
    photos = prepare_views(root)
    reuse = root / "poses"
    if reuse.exists():
        import pycolmap

        model = pycolmap.Reconstruction(str(reuse))
    else:
        model = solve_cameras(root, photos)
        reuse.mkdir()
        model.write_binary(str(reuse))
    views = calibrated_views(model, photos, strategy)
    points, normals, side = surface(views, strategy)
    colours = sample_colour(points, normals, side, views, strategy)
    (root / "result.splat").write_bytes(encode(points, normals, colours, side))
    (root / "registered.txt").write_text(str(len(views)), encoding="ascii")


if __name__ == "__main__":
    try:
        reconstruct(Path(sys.argv[1]), sys.argv[2])
    except ValueError as exc:
        (Path(sys.argv[1]) / "failure.txt").write_text(str(exc), encoding="utf-8")
        sys.exit(2)

"""可放置 GLB 的规范化和不可变副本；调用方不能传入文件路径。"""

import hashlib
import io
import json
import re
import struct
from pathlib import Path

import numpy as np
import trimesh
from PIL import Image

from .glb_limits import validate_glb_budget
from .glb_names import normalize_glb_names
from .public_errors import diagnostic


def load_glb(data):
    if len(data) > 100 * 1024 * 1024:
        raise ValueError(diagnostic("glbLimit"))
    if len(data) < 20 or data[:4] != b"glTF":
        raise ValueError(diagnostic("glbInvalid"))
    _, version, length, size, kind = struct.unpack_from("<4sIIII", data)
    if version != 2 or length != len(data) or kind != 0x4E4F534A:
        raise ValueError(diagnostic("glbIncomplete"))
    if size > 4 * 1024 * 1024 or 20 + size > len(data):
        raise ValueError(diagnostic("glbIndexInvalid"))
    try:
        document = json.loads(data[20 : 20 + size])
        for item in document.get("buffers", []) + document.get("images", []):
            if item.get("uri") and not item["uri"].startswith("data:"):
                raise ValueError(diagnostic("glbEmbeddedAssets"))
        validate_glb_budget(document, data, size)
        scene = trimesh.load(io.BytesIO(data), file_type="glb", force="scene")
    except (
        KeyError, IndexError, TypeError, AttributeError, RecursionError, OSError,
        struct.error, json.JSONDecodeError, UnicodeDecodeError, Image.DecompressionBombError,
    ) as exc:
        raise ValueError(diagnostic("glbMalformed")) from exc
    _validated_bounds(scene)
    return scene


def _validated_bounds(scene):
    bounds = scene.bounds
    if bounds is None or not np.isfinite(bounds).all():
        raise ValueError(diagnostic("glbEmpty"))
    size = bounds[1] - bounds[0]
    if (size < 1e-5).any():
        raise ValueError(diagnostic("glbDimensions"))
    return bounds


def sample_part_tags(tags):
    return {key: value for key, value in tags.items()
            if key.startswith("fixture_") or key in {"normal_strength", "surface_category", "soft_role"}}


def normalize_glb(data, *, preserve_sample=False, preserve_collection=False):
    # The bundled sample already has an in-memory scene for each group.
    # Uploaded bytes always go through the full GLB checks.
    if preserve_sample and isinstance(data, trimesh.Scene):
        source = data
        bounds = _validated_bounds(source)
    else:
        source = load_glb(data)
        bounds = source.bounds
    offset = [
        (bounds[0, 0] + bounds[1, 0]) / 2,
        bounds[0, 1],
        (bounds[0, 2] + bounds[1, 2]) / 2,
    ]
    scene = trimesh.Scene()
    metadata = {child: edge.get("metadata", {}) for (_, child), edge in source.graph.transforms.edge_data.items()}
    for index, node in enumerate(source.graph.nodes_geometry):
        transform, geometry = source.graph[node]
        mesh = source.geometry[geometry].copy(include_cache=True)
        mesh.apply_transform(transform)
        mesh.apply_translation(-np.array(offset))
        # Only the bundled sample may retain lights and editable surface roles.
        tags = metadata.get(node, {})
        extras = sample_part_tags(tags) if preserve_sample else {}
        if preserve_collection:
            for key in ("collection_material", "asset_role"):
                value = tags.get(key)
                if isinstance(value, str) and re.fullmatch(r"[a-z_]{1,32}", value):
                    extras[key] = value
        scene.add_geometry(mesh, node_name=f"part_{index}", geom_name=f"part_{index}", metadata=extras)
    return scene.export(file_type="glb", tree_postprocessor=normalize_glb_names), (bounds[1] - bounds[0])[[0, 2, 1]].tolist()


def snapshot_file(root, asset_id):
    if not re.fullmatch(r"snapshot:[a-f0-9]{64}", asset_id or ""):
        raise ValueError(diagnostic("snapshotReference"))
    path = Path(root) / f"{asset_id.split(':')[1]}.glb"
    if not path.is_file():
        raise ValueError(diagnostic("snapshotMissing"))
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != asset_id.split(":")[1]:
        raise ValueError(diagnostic("snapshotIntegrity"))
    return path


def save_snapshot(root, data, *, preserve_sample=False, preserve_collection=False):
    normalized, dimensions = normalize_glb(
        data, preserve_sample=preserve_sample, preserve_collection=preserve_collection
    )
    digest = hashlib.sha256(normalized).hexdigest()
    folder = Path(root)
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{digest}.glb"
    if not path.exists():
        # 独立临时文件，替换为同内容地址；并发不会读到半写入的 GLB。
        from uuid import uuid4

        temporary = folder / f"{uuid4().hex}.tmp"
        try:
            temporary.write_bytes(normalized)
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)
    return f"snapshot:{digest}", dimensions

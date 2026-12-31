"""把共享白模模板转换为可复用的 GLB 网格。"""

import base64
import json
import subprocess

import numpy as np
import trimesh

from ..config import ROOT
from ..white_furniture import WHITE_FURNITURE


def mesh_array(encoded):
    values = np.frombuffer(base64.b64decode(encoded, validate=True), dtype=np.float32)
    if not values.size or values.size % 9 or not np.isfinite(values).all():
        raise ValueError("Invalid triangle data")
    return values


def white_meshes(items):
    """同款同尺寸只建一次，与俯视图、全景和家具区域图使用同一份几何。"""
    requests = {}
    for index, item in enumerate(items):
        key = item.get("white_template")
        if (
            not key
            or item.get("asset_id")
            or item.get("diy")
            or WHITE_FURNITURE.get(key, {}).get("kind") != item["kind"]
        ):
            continue
        spec = (key, item["width"], item["depth"], item["height"])
        requests.setdefault(spec, []).append(index)
    if not requests:
        return {}
    try:
        output = subprocess.run(
            ["node", str(ROOT / "scripts/white_furniture_meshes.mjs")],
            input=json.dumps(list(requests)).encode(),
            stdout=subprocess.PIPE,
            check=True,
            timeout=15,
        )
    except (OSError, subprocess.SubprocessError) as exc:
        # 独立 Python 环境仍可交付基础模型，网页按布局中的模板重新取景。
        print(f"White model mesh export unavailable, using basic geometry: {exc}")
        return {}
    try:
        meshes = json.loads(output.stdout)
        if not isinstance(meshes, list) or len(meshes) != len(requests):
            raise ValueError("Mesh count does not match the request")
    except ValueError as exc:
        print(f"Invalid white model mesh response, using basic geometry: {exc}")
        return {}

    result = {}
    for (spec, indices), data in zip(requests.items(), meshes, strict=True):
        if data is None:
            continue
        try:
            vertices = mesh_array(data["positions"])
            normals = mesh_array(data["normals"])
            if vertices.size != normals.size:
                raise ValueError("Vertex and normal counts do not match")
        except (KeyError, TypeError, ValueError) as exc:
            print(f"Invalid mesh for white model {spec[0]}, using basic geometry: {exc}")
            continue
        mesh = trimesh.Trimesh(
            vertices=vertices.reshape(-1, 3),
            faces=np.arange(vertices.size // 3).reshape(-1, 3),
            vertex_normals=normals.reshape(-1, 3),
            process=False,
        )
        for index in indices:
            result[index] = (f"white_{indices[0]}", mesh)
    return result

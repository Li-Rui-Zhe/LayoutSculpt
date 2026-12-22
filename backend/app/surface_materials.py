"""Turn surface catalog entries and saved designs into render materials."""

import re
from pathlib import Path

from PIL import Image
from trimesh.visual.material import PBRMaterial

from .spatial.surface_catalog import (
    CATALOG,
    CUSTOM_COLOR_PATTERN,
    FLOOR_MATERIALS,
    MATERIALS,
    ROOT,
    TEXTURE_PATTERN,
    WALL_MATERIALS,
    TextureReference,
)
from .surface_design import embedded_design

__all__ = [
    "CATALOG",
    "CUSTOM_COLOR_PATTERN",
    "FLOOR_MATERIALS",
    "MATERIALS",
    "ROOT",
    "TEXTURE_PATTERN",
    "WALL_MATERIALS",
    "TextureReference",
    "apply_surface_optics",
    "floor_material",
    "surface_material",
    "wall_material",
]


def surface_material(identifier, category="floor", texture_root=None):
    if isinstance(identifier, str) and re.fullmatch(TEXTURE_PATTERN, identifier):
        root = Path(texture_root) if texture_root else ROOT / "data/materials"
        path = root / f"{identifier.split(':')[1]}.png"
        if not path.is_file():
            raise ValueError("此自定义贴图缺失，请重新导入素材或恢复项目包")
        design = embedded_design(path)
        with Image.open(path) as image:
            return PBRMaterial(
                name=f"{'地板' if category == 'floor' else '墙面'}_素材_{identifier}",
                baseColorFactor=[255, 255, 255, 255],
                roughnessFactor=design.roughness if design else 0.8,
                metallicFactor=design.optics.metalness if design and design.optics else 0,
                doubleSided=bool(design and design.optics and design.optics.transmission > 0),
                baseColorTexture=image.copy(),
            )
    if isinstance(identifier, str) and re.fullmatch(CUSTOM_COLOR_PATTERN, identifier):
        item = {"color": identifier[6:], "texture": ""}
    elif identifier in (FLOOR_MATERIALS if category == "floor" else WALL_MATERIALS):
        item = MATERIALS[identifier]
    else:
        raise ValueError("未知的表面材质")
    rgb = [int(item["color"][i : i + 2], 16) / 255 for i in (1, 3, 5)]
    linear = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb]
    surface = item.get("surface") or {
        "wood": "planks",
        "stone": "stone",
        "linen": "linen",
    }.get(item["texture"])
    prefix = "地板" if category == "floor" else "墙面"
    kwargs = {
        "name": f"{prefix}_素材_{identifier}",
        "baseColorFactor": [*linear, 1.0],
        "metallicFactor": 0,
        "roughnessFactor": item.get(
            "roughness",
            {"planks": 0.44, "stone": 0.62, "linen": 0.94}.get(surface, 0.8),
        ),
    }
    if surface:
        for field, channel in [
            ("baseColorTexture", "color"),
            ("normalTexture", "normal"),
        ]:
            with Image.open(
                ROOT / f"public/materials/{surface}_{channel}.png"
            ) as image:
                kwargs[field] = image.copy()
    return PBRMaterial(**kwargs)


def floor_material(identifier, texture_root=None):
    return surface_material(identifier, "floor", texture_root)


def wall_material(identifier, texture_root=None):
    if identifier not in WALL_MATERIALS and not re.fullmatch(
        TEXTURE_PATTERN, identifier or ""
    ):
        raise ValueError("未知的墙面素材")
    return surface_material(identifier, "walls", texture_root)


def apply_surface_optics(tree, texture_root):
    """trimesh 不写透射扩展，在最终 glTF 材质表中补齐，并保留金属度。"""
    from .surface_optics import gltf_optics

    cache = {}
    for material in tree.get("materials", []):
        name = material.get("name", "")
        if not name.startswith(("墙面_素材_", "地板_素材_")):
            continue
        match = re.search(r"texture:([a-f0-9]{64})(?:_|$)", name)
        if not match:
            continue
        digest = match[1]
        if digest not in cache:
            path = Path(texture_root) / f"{digest}.png"
            cache[digest] = embedded_design(path) if path.is_file() else None
        design = cache[digest]
        if not design or not design.optics:
            continue
        optics = design.optics
        material.setdefault("pbrMetallicRoughness", {})["metallicFactor"] = optics.metalness
        extensions = gltf_optics(optics)
        if extensions:
            material.setdefault("extensions", {}).update(extensions)
            used = tree.setdefault("extensionsUsed", [])
            used.extend(key for key in extensions if key not in used)
            material["doubleSided"] = True

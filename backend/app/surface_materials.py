"""Turn surface catalog entries and saved designs into render materials."""

import re
from pathlib import Path

from PIL import Image
from trimesh.visual.material import PBRMaterial

from .public_errors import diagnostic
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
            raise ValueError(diagnostic("surfaceTextureMissing"))
        design = embedded_design(path)
        with Image.open(path) as image:
            return PBRMaterial(
                name=f"{'floor' if category == 'floor' else 'wall'}_material_{identifier}",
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
        raise ValueError(diagnostic("surfaceUnknown"))
    rgb = [int(item["color"][i : i + 2], 16) / 255 for i in (1, 3, 5)]
    linear = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb]
    surface = item.get("surface") or {
        "wood": "planks",
        "stone": "stone",
        "linen": "linen",
    }.get(item["texture"])
    prefix = "floor" if category == "floor" else "wall"
    kwargs = {
        "name": f"{prefix}_material_{identifier}",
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
        raise ValueError(diagnostic("wallMaterialUnknown"))
    return surface_material(identifier, "walls", texture_root)


def apply_surface_optics(tree, texture_root):
    """trimesh 不写透射扩展，在最终 glTF 材质表中补齐，并保留金属度。"""
    from .surface_optics import gltf_optics

    # glTF references materials by index. Names are freely editable display labels.
    materials = tree.get("materials", [])
    for node in tree.get("nodes", []):
        meta = node.get("extras", {})
        if "mesh" not in node:
            continue
        for primitive in tree["meshes"][node["mesh"]]["primitives"]:
            if "material" not in primitive:
                continue
            material = materials[primitive["material"]]
            category = meta.get("surface_category")
            if category:
                extras = material.setdefault("extras", {})
                extras["surface_category"] = category
                identifier = meta.get("wall_material") or meta.get("floor_material")
                if identifier:
                    extras["surface_id"] = identifier
            if "normal_strength" in meta and "normalTexture" in material:
                material["normalTexture"]["scale"] = meta["normal_strength"]

    cache = {}
    for material in materials:
        identifier = material.get("extras", {}).get("surface_id", "")
        if "normalTexture" in material:
            normal = material["normalTexture"]
            normal.setdefault("scale", MATERIALS.get(identifier, {}).get("normalStrength", 0.18))
        if not re.fullmatch(TEXTURE_PATTERN, identifier):
            continue
        digest = identifier.split(":")[1]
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

"""GLB palette, procedural textures and material roles."""

import math
from functools import lru_cache

import numpy as np
import trimesh
from PIL import Image

from .config import ROOT
from .glb_names import MATERIAL_NAMES as NAMES

PALETTES = {
    "natural": {
        "wall": (0.78, 0.75, 0.68),
        "wood": (0.55, 0.37, 0.21),
        "floor": (0.66, 0.51, 0.33),
        "fabric": (0.86, 0.83, 0.75),
        "accent": (0.36, 0.49, 0.41),
    },
    "cream": {
        "wall": (0.87, 0.84, 0.76),
        "wood": (0.69, 0.54, 0.36),
        "floor": (0.75, 0.64, 0.47),
        "fabric": (0.93, 0.87, 0.75),
        "accent": (0.63, 0.48, 0.36),
    },
    "modern": {
        "wall": (0.68, 0.70, 0.69),
        "wood": (0.29, 0.23, 0.19),
        "floor": (0.44, 0.36, 0.29),
        "fabric": (0.69, 0.73, 0.74),
        "accent": (0.21, 0.31, 0.37),
    },
}
FIXED = {
    "stone": (0.76, 0.75, 0.70),
    "white": (0.90, 0.91, 0.88),
    "metal": (0.50, 0.39, 0.21),
    "glass": (0.26, 0.47, 0.51),
    "leaf": (0.18, 0.32, 0.13),
    "base": (0.055, 0.075, 0.077),
    "dark": (0.055, 0.065, 0.065),
    "soil": (0.09, 0.055, 0.03),
}
NORMALS = {
    "wood": "wood",
    "floor": "planks",
    "fabric": "linen",
    "accent": "linen",
    "stone": "stone",
}
SURFACE_CATEGORIES = {
    "wall": "walls",
    "floor": "floor",
    "fabric": "fabric",
    "accent": "fabric",
}


def asset_surface(kind, tags):
    palette = tags.get("collection_material")
    role = tags.get("asset_role")
    metadata = {
        key: tags[key]
        for key in ("normal_strength", "surface_category", "soft_role")
        if key in tags
    }
    if palette:
        metadata["normal_strength"] = 1.0
        if palette in {"linen", "cream", "sage"}:
            role = "fabric"
    if role in {"fabric", "accent"}:
        metadata["surface_category"] = "fabric"
        metadata["soft_role"] = soft_role(kind, role)
    return metadata


def asset_tags(scene):
    return {
        child: edge.get("metadata") or {}
        for (_, child), edge in scene.graph.transforms.edge_data.items()
    }


def soft_role(kind, role):
    if kind == "rug":
        return "rug"
    if kind == "bed":
        return "bedding"
    return "accent" if role == "accent" else "upholstery"


@lru_cache(maxsize=2)
def tile_texture(dark=False):
    """Quiet 60 cm porcelain tiles, without the wood normal map used previously."""
    y, x = np.mgrid[:512, :512]
    noise = np.random.default_rng(8).normal(0, 0.65, (512, 512))
    joints = (x % 256 < 2) | (y % 256 < 2)
    base = np.array([174, 178, 175] if dark else [222, 216, 201])
    pixels = np.clip(base + noise[..., None] - joints[..., None] * 24, 0, 255).astype(
        np.uint8
    )
    return Image.fromarray(pixels)


@lru_cache(maxsize=6)
def wood_texture(style, floor=False):
    y, x = np.mgrid[:512, :512] / 512
    rng = np.random.default_rng(31)
    grain = 0.018 * np.sin((x * 65 + 0.18 * np.sin(y * 9)) * 2 * math.pi)
    grain += 0.012 * np.sin((x * 23 + 0.25 * np.sin(y * 5)) * 2 * math.pi)
    grain += rng.normal(0, 0.003, x.shape)
    factor = 0.91 + grain
    if floor:
        board = np.floor(x * 6).astype(int)
        factor += np.array([-0.018, 0.012, 0.005, -0.009, 0.022, -0.006])[board]
        joints = ((x * 6) % 1 < 0.008) | ((y + board * 0.317) % 1 < 0.004)
        factor = np.where(joints, factor * 0.77, factor)
    color = np.array(PALETTES[style]["floor" if floor else "wood"]) ** (1 / 2.2)
    return Image.fromarray(
        np.clip(color * factor[..., None] * 255, 0, 255).astype(np.uint8)
    )


def build_material(role, style, finish=None):
    color = {**PALETTES[style], **FIXED}[role]
    name = NAMES[role] if not finish else f"{NAMES[role]}_{finish}"
    kwargs = {
        "name": name,
        "baseColorFactor": [*(round(c * 255) for c in color), 255],
        "roughnessFactor": 0.25
        if role in {"metal", "white", "glass"}
        else 0.92
        if role in {"fabric", "accent"}
        else 0.42
        if role in {"wood", "floor"}
        else 0.63,
        "metallicFactor": 0.78 if role == "metal" else 0,
    }
    if role == "glass":
        kwargs.update(
            alphaMode="BLEND", doubleSided=True, baseColorFactor=[66, 120, 130, 100]
        )
    if role in NORMALS:
        if role == "floor" and finish in {"tile", "stone"}:
            kwargs.update(
                baseColorFactor=[255, 255, 255, 255],
                baseColorTexture=tile_texture(finish == "stone"),
                roughnessFactor=0.68,
            )
            return trimesh.visual.material.PBRMaterial(**kwargs)
        if role in {"wood", "floor"}:
            texture_style = {"oak": "natural", "walnut": "modern"}.get(finish, style)
            kwargs.update(
                baseColorFactor=[255, 255, 255, 255],
                baseColorTexture=wood_texture(texture_style, role == "floor"),
                roughnessFactor=0.58 if role == "wood" else 0.65,
            )
            return trimesh.visual.material.PBRMaterial(**kwargs)
        color_file = (
            {
                "oak": "natural_floor_color.png",
                "walnut": "modern_floor_color.png",
                "tile": "cream_stone_color.png",
                "stone": "modern_stone_color.png",
            }.get(finish)
            if role == "floor"
            else None
        ) or f"{style}_{role}_color.png"
        textures = ROOT / "public" / "materials"
        kwargs["baseColorFactor"] = [255, 255, 255, 255]
        kwargs["baseColorTexture"] = Image.open(textures / color_file).copy()
        kwargs["normalTexture"] = Image.open(
            textures / f"{NORMALS[role]}_normal.png"
        ).copy()
    return trimesh.visual.material.PBRMaterial(**kwargs)

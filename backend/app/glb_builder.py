"""Build validated apartment layouts directly as GLB, without a Blender runtime."""

import argparse
import base64
import hashlib
import json
import math
import subprocess
from functools import lru_cache
from pathlib import Path

import numpy as np
import trimesh
from PIL import Image
from shapely import set_precision
from shapely.geometry import Point, Polygon
from shapely.ops import unary_union

from backend.app.surface_materials import (
    MATERIALS as SURFACE_MATERIALS,
)
from backend.app.surface_materials import (
    apply_surface_optics,
    floor_material,
    wall_material,
)

from .architecture import BOUNDARY_GLASS, section_finish, wall_footprint, wall_sections
from .balcony import add_boundary_frames
from .config import ROOT
from .diy_geometry import design_meshes
from .diy_schema import DiyDesign
from .furniture_details import construct, construct_basic, kitchen_details
from .library_models import snapshot_file
from .opening_visuals import add_opening_variant
from .wall_surfaces import add_wall_surfaces
from .white_furniture import WHITE_FURNITURE

CUT_HEIGHT = 1.2
WALL_GRID_METERS = 1e-6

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
NAMES = {
    "wall": "墙面_乳胶漆",
    "wood": "木材_实木",
    "floor": "地板_拼接木纹",
    "fabric": "软装_织物",
    "accent": "软装_配色织物",
    "stone": "石材_细纹",
    "white": "陶瓷_暖白",
    "metal": "金属_拉丝黄铜",
    "glass": "玻璃_浅蓝",
    "leaf": "植物_叶片",
    "base": "建筑_炭黑",
    "dark": "细节_石墨",
    "soil": "植物_土壤",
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
ROLE_BY_NAME = {name: role for role, name in NAMES.items()}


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


def _material(role, style, finish=None):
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


def _wall_solids(mesh):
    # At a mixed-finish T-junction, two solids can share an edge but no face.
    # Export them separately so GLB vertex welding cannot join their four faces.
    if not mesh.is_volume:
        parts = mesh.split(only_watertight=False, repair=False)
        if (len(parts) > 1 and sum(len(part.faces) for part in parts) == len(mesh.faces)
                and all(part.is_volume for part in parts)):
            return parts
    return [mesh]


def _union_wall_mesh(parts):
    mesh = trimesh.boolean.union(parts, engine="manifold")
    # GLB stores float32 positions. Distinct boolean vertices can coincide at
    # that precision, leaving zero-area faces attached to otherwise sound edges.
    mesh.vertices = mesh.vertices.astype(np.float32)
    mesh.merge_vertices(merge_tex=True, merge_norm=True)
    a, b, c = mesh.faces.T
    mesh.update_faces((a != b) & (b != c) & (c != a))
    mesh.remove_unreferenced_vertices()
    return mesh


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
        print(f"白模网格导出不可用，使用基础几何：{exc}")
        return {}
    result = {}
    for indices, data in zip(requests.values(), json.loads(output.stdout), strict=True):
        vertices = np.frombuffer(base64.b64decode(data["positions"]), dtype=np.float32)
        normals = np.frombuffer(base64.b64decode(data["normals"]), dtype=np.float32)
        mesh = trimesh.Trimesh(
            vertices=vertices.reshape(-1, 3),
            faces=np.arange(vertices.size // 3).reshape(-1, 3),
            vertex_normals=normals.reshape(-1, 3),
            process=False,
        )
        for index in indices:
            result[index] = (f"white_{indices[0]}", mesh)
    return result


class Builder:
    def __init__(self, document, catalog_path, library_dir=None):
        self.library_dir = library_dir
        self.texture_root = (
            Path(library_dir).parent / "materials"
            if library_dir
            else ROOT / "data/materials"
        )
        self.document = document
        self.scene = trimesh.Scene()
        self.style = document.get("style", "natural")
        self.materials = {role: _material(role, self.style) for role in NAMES}
        self.catalog_path = Path(catalog_path)
        self.catalog = json.loads(self.catalog_path.read_text(encoding="utf-8"))
        self.entries = {entry["kind"]: entry for entry in self.catalog["items"]}
        self.asset_cache = {}
        self.white_meshes = white_meshes(document.get("furniture", []))
        self.asset_hashes = {}
        self.instances = []
        self.fallback = []
        self.part_transform = None
        self.part_metadata = None
        self.cut_metadata = None
        self.node_index = 0
        outline = document["outline"]
        self.cx = (min(p["x"] for p in outline) + max(p["x"] for p in outline)) / 2
        self.cz = (min(p["y"] for p in outline) + max(p["y"] for p in outline)) / 2

    def add(self, name, mesh, role, transform=None, metadata=None, material=None):
        mat = material or self.materials[role]
        mesh = mesh.copy()
        mesh.unmerge_vertices()
        # A face has its own UVs, so adjacent faces can map textures independently.
        uv = np.zeros((len(mesh.vertices), 2), dtype=np.float64)
        for face, normal in zip(mesh.faces, mesh.face_normals):
            axis = int(np.argmax(np.abs(normal)))
            points = mesh.vertices[face]
            uv[face] = (
                points[:, (0, 2) if axis == 1 else (2, 1) if axis == 0 else (0, 1)] / 2
            )
        if metadata and metadata.get("structure_kind") == "room":
            angle = math.radians(metadata.get("floor_rotation", 0))
            uv = uv @ np.array(
                [
                    [math.cos(angle), -math.sin(angle)],
                    [math.sin(angle), math.cos(angle)],
                ]
            )
            if metadata.get("floor_pattern") == "tiles":
                uv *= 2
                uv /= np.array(
                    [
                        metadata.get("floor_tile_width", 0.6),
                        metadata.get("floor_tile_depth", 0.6),
                    ]
                )
            else:
                uv /= metadata.get("floor_scale", 1)
        mesh.visual = trimesh.visual.TextureVisuals(uv=uv, material=mat)
        if self.part_transform is not None:
            transform = self.part_transform @ (
                transform if transform is not None else np.eye(4)
            )
        metadata = {**(self.part_metadata or {}), **(metadata or {})}
        # Scene graph node names are identifiers, not labels: duplicate names replace
        # earlier transforms. Every wall piece, window frame and lamp must be unique.
        self.node_index += 1
        node_name = f"{name}_{self.node_index}"
        self.scene.add_geometry(
            mesh,
            node_name=node_name,
            geom_name=node_name,
            transform=transform,
            metadata=metadata,
        )

    def box(self, name, center, size, role, angle=0, material=None, metadata=None):
        if min(size) <= 0:
            return
        mesh = trimesh.creation.box(extents=size)
        transform = trimesh.transformations.rotation_matrix(angle, [0, 1, 0])
        transform[:3, 3] = center
        self.add(name, mesh, role, transform, metadata=metadata, material=material)

    def architectural_box(self, name, center, size, role, angle=0, material=None):
        """Export full architecture; split at the viewer's cut plane with solid caps."""
        bottom, top = center[1] - size[1] / 2, center[1] + size[1] / 2
        for low, high in [
            (bottom, min(top, CUT_HEIGHT)),
            (max(bottom, CUT_HEIGHT), top),
        ]:
            if high - low < 0.001:
                continue
            self.box(
                name,
                [center[0], (low + high) / 2, center[2]],
                [size[0], high - low, size[2]],
                role,
                angle,
                material,
                {**(self.cut_metadata or {}), "cutaway_upper": low >= CUT_HEIGHT and not (self.cut_metadata or {}).get("cutaway_keep")},
            )

    def cylinder(self, name, center, radius, height, role, metadata=None):
        mesh = trimesh.creation.cylinder(radius=radius, height=height, sections=24)
        mesh.apply_transform(
            trimesh.transformations.rotation_matrix(-math.pi / 2, [1, 0, 0])
        )
        self.add(
            name,
            mesh,
            role,
            trimesh.transformations.translation_matrix(center),
            metadata=metadata,
        )

    def sphere(self, name, center, radii, role, metadata=None, material=None):
        mesh = trimesh.creation.icosphere(subdivisions=2)
        mesh.apply_scale(radii)
        self.add(
            name,
            mesh,
            role,
            trimesh.transformations.translation_matrix(center),
            metadata,
            material,
        )

    def slab(self, name, points, top, depth, role, material=None, metadata=None):
        polygon = Polygon([(p["x"] - self.cx, -(p["y"] - self.cz)) for p in points])
        mesh = trimesh.creation.extrude_polygon(polygon, depth, engine="earcut")
        mesh.apply_transform(
            trimesh.transformations.rotation_matrix(-math.pi / 2, [1, 0, 0])
        )
        mesh.apply_translation([0, top - depth, 0])
        self.add(name, mesh, role, material=material, metadata=metadata)

    def library_furniture(self, item, number, placement):
        if self.library_dir is None:
            raise ValueError("未配置家具副本目录")
        identifier = item["asset_id"]
        if identifier not in self.asset_cache:
            path = snapshot_file(self.library_dir, identifier)
            scene = trimesh.load(path, force="scene")
            parts = []
            for index, node in enumerate(scene.graph.nodes_geometry):
                transform, geometry = scene.graph[node]
                name = f"library_{identifier.split(':')[1]}_{index}"
                self.scene.geometry[name] = scene.geometry[geometry].copy(include_cache=True)
                parts.append((name, transform))
            self.asset_cache[identifier] = (scene.extents, parts)
        extents, parts = self.asset_cache[identifier]
        scale = np.diag(
            [
                item["width"] / extents[0],
                item["height"] / extents[1],
                item["depth"] / extents[2],
                1,
            ]
        )
        for index, (geometry, transform) in enumerate(parts):
            name = f"素材家具_{number}_{index}"
            self.scene.graph.update(
                frame_to=name,
                geometry=geometry,
                matrix=placement @ scale @ transform,
                metadata={
                    "room_id": item["room_id"],
                    "furniture_index": number - 1,
                    "furniture_name": item.get("name", ""),
                    "asset_id": identifier,
                },
            )
        self.asset_hashes[identifier] = identifier.split(":")[1]
        self.instances.append(
            {
                "asset_id": identifier,
                "kind": item["kind"],
                "room_id": item["room_id"],
                "dimensions": [item["width"], item["depth"], item["height"]],
            }
        )

    def furniture(self, item, number):
        entry = self.entries.get(item["kind"])
        rotation = trimesh.transformations.rotation_matrix(
            -math.radians(item["rotation"]), [0, 1, 0]
        )
        placement = (
            trimesh.transformations.translation_matrix(
                [
                    item["x"] - self.cx,
                    0.035 + item.get("elevation", 0),
                    item["y"] - self.cz,
                ]
            )
            @ rotation
        )
        if item.get("asset_id"):
            self.library_furniture(item, number, placement)
            return
        if number - 1 in self.white_meshes:
            name, mesh = self.white_meshes[number - 1]
            template = WHITE_FURNITURE[item["white_template"]]
            if name not in self.scene.geometry:
                mesh.visual = trimesh.visual.TextureVisuals(material=self.materials["white"])
                self.scene.geometry[name] = mesh
            self.scene.graph.update(
                frame_to=f"白模家具_{number}",
                matrix=placement,
                geometry=name,
                metadata={
                    "room_id": item["room_id"],
                    "furniture_index": number - 1,
                    "white_template": item["white_template"],
                    "guide_kind": template.get("guide", item["kind"]),
                },
            )
            self.instances.append(
                {
                    "asset_id": f"white_{item['white_template']}",
                    "kind": item["kind"],
                    "room_id": item["room_id"],
                    "dimensions": [item["width"], item["depth"], item["height"]],
                }
            )
            return
        if item.get("white_template"):
            self.fallback.append(item["white_template"])
        self.part_transform = placement
        self.part_metadata = {
            "room_id": item["room_id"],
            "furniture_index": number - 1,
            "furniture_name": item.get("name", ""),
        }
        try:
            if item["kind"] == "custom":
                design = DiyDesign.model_validate(item.get("diy"))
                for part, mesh, material in design_meshes(
                    design, [item["width"], item["depth"], item["height"]]
                ):
                    self.add(
                        f"DIY_{part.name}",
                        mesh,
                        "wood",
                        material=material,
                        metadata={"diy_part_id": part.id},
                    )
                detailed = True
            else:
                use_updated_asset = (
                    self.document.get("furniture_mode", "library") == "library"
                    and entry
                    and item["kind"]
                    in {"shower", "shower_walk_in", "shower_open", "refrigerator"}
                )
                detailed = False if use_updated_asset else construct(self, item)
            if not detailed and self.document.get("furniture_mode") == "basic":
                detailed = construct_basic(self, item)
        finally:
            self.part_transform = None
            self.part_metadata = None
        if detailed:
            self.instances.append(
                {
                    "asset_id": f"parametric_{item['kind']}",
                    "kind": item["kind"],
                    "room_id": item["room_id"],
                    "dimensions": [item["width"], item["depth"], item["height"]],
                }
            )
            return
        if self.document.get("furniture_mode", "library") == "library" and entry:
            path = self.catalog_path.parent / "glb" / f"{entry['kind']}.glb"
            if not path.is_file():
                raise FileNotFoundError(f"家具资产缺失：{path.name}")
            if entry["kind"] not in self.asset_cache:
                self.asset_hashes[entry["kind"]] = hashlib.sha256(
                    path.read_bytes()
                ).hexdigest()
                asset = trimesh.load(path, force="scene")
                parts = []
                for index, node in enumerate(asset.graph.nodes_geometry):
                    transform, geometry = asset.graph[node]
                    mesh = asset.geometry[geometry].copy(include_cache=True)
                    role = ROLE_BY_NAME.get(mesh.visual.material.name)
                    if role:
                        mesh.visual.material = self.materials[role]
                    geom_name = f"asset_{entry['kind']}_{index}"
                    self.scene.geometry[geom_name] = mesh
                    parts.append((geom_name, transform, node.rsplit("_", 1)[0]))
                self.asset_cache[entry["kind"]] = parts
            scale = trimesh.transformations.scale_matrix(1)
            scale[0, 0] = item["width"] / entry["dimensions"][0]
            scale[1, 1] = item["height"] / entry["dimensions"][2]
            scale[2, 2] = item["depth"] / entry["dimensions"][1]
            place = placement @ scale
            for part, transform, role in self.asset_cache[entry["kind"]]:
                self.scene.graph.update(
                    frame_to=f"家具_{item['room_id']}_{number}_{part}",
                    matrix=place @ transform,
                    geometry=part,
                    metadata={
                        "room_id": item["room_id"],
                        "furniture_index": number - 1,
                        "asset_id": entry["id"],
                        "panorama_part": role,
                    },
                )
            self.part_transform = placement
            self.part_metadata = {"furniture_index": number - 1, "room_id": item["room_id"]}
            try:
                kitchen_details(self, item)
            finally:
                self.part_transform = None
                self.part_metadata = None
            self.instances.append(
                {
                    "asset_id": entry["id"],
                    "kind": item["kind"],
                    "room_id": item["room_id"],
                    "dimensions": [item["width"], item["depth"], item["height"]],
                }
            )
            return
        if not entry and self.document.get("furniture_mode", "library") == "library":
            self.fallback.append(item["kind"])
        self.box(
            f"基础家具_{number}",
            [
                item["x"] - self.cx,
                item["height"] / 2 + 0.035 + item.get("elevation", 0),
                item["y"] - self.cz,
            ],
            [item["width"], item["height"], item["depth"]],
            "wood",
            -math.radians(item["rotation"]),
            metadata={"furniture_index": number - 1, "room_id": item["room_id"]},
        )

    def light_fixture(self, fixture):
        from .fixture_models import add_fixture
        add_fixture(self, fixture)

    def wall_network(self):
        """Union the wall footprint before extrusion, including L/T corners."""
        colors = {
            "white": (0.88, 0.89, 0.85),
            "cream": (0.84, 0.78, 0.66),
            "sage": (0.52, 0.63, 0.49),
            "gray": (0.51, 0.56, 0.57),
        }
        groups = {}
        backdrop = set_precision(unary_union([
            wall_footprint(w) for w in self.document["walls"] if w.get("cutaway_keep")
        ]), WALL_GRID_METERS)
        retained = {}
        for bottom, top, finish, shape in wall_sections(self.document, CUT_HEIGHT):
            # Close sub-micrometre slits between nominally coincident wall edges
            # before extrusion, while the reference sections retain full precision.
            shape = set_precision(shape, WALL_GRID_METERS)
            if bottom >= CUT_HEIGHT and not backdrop.is_empty:
                kept = shape.intersection(backdrop)
                pieces = [kept] if kept.geom_type == "Polygon" else getattr(kept, "geoms", [])
                for piece in pieces:
                    if piece.geom_type != "Polygon" or piece.area < 1e-8:
                        continue
                    part = trimesh.creation.extrude_polygon(piece.simplify(1e-7, preserve_topology=True), top - bottom, engine="earcut")
                    part.apply_transform(trimesh.transformations.rotation_matrix(math.pi / 2, [1, 0, 0]))
                    part.apply_translation([-self.cx, top, -self.cz])
                    retained.setdefault(finish, []).append(part)
            color = colors.get(finish)
            material = (
                trimesh.visual.material.PBRMaterial(
                    name=f"墙面_微调_{finish}",
                    baseColorFactor=[*(round(c * 255) for c in color), 255],
                    roughnessFactor=0.75,
                    metallicFactor=0,
                )
                if color
                else None
            )
            polygons = [shape] if shape.geom_type == "Polygon" else list(shape.geoms)
            for polygon in polygons:
                if polygon.geom_type != "Polygon" or polygon.area < 1e-8:
                    continue
                # Union leaves redundant collinear vertices. Earcut can omit
                # them from caps while extrusion retains them on sides.
                polygon = polygon.simplify(1e-7, preserve_topology=True)
                mesh = trimesh.creation.extrude_polygon(
                    polygon, top - bottom, engine="earcut"
                )
                # Plan y is world z; preserve triangle winding with a proper rotation.
                mesh.apply_transform(
                    trimesh.transformations.rotation_matrix(math.pi / 2, [1, 0, 0])
                )
                mesh.apply_translation([-self.cx, top, -self.cz])
                groups.setdefault((finish, bottom >= CUT_HEIGHT), []).append(mesh)
                if bottom == 0 and finish != BOUNDARY_GLASS:
                    trim = polygon.buffer(0.014, join_style=2).difference(polygon)
                    rings = [trim] if trim.geom_type == "Polygon" else list(trim.geoms)
                    for ring in rings:
                        if ring.geom_type != "Polygon" or ring.area < 1e-8:
                            continue
                        skirt = trimesh.creation.extrude_polygon(
                            ring, 0.085, engine="earcut"
                        )
                        skirt.apply_transform(
                            trimesh.transformations.rotation_matrix(
                                math.pi / 2, [1, 0, 0]
                            )
                        )
                        skirt.apply_translation([-self.cx, 0.115, -self.cz])
                        self.add("连续踢脚线", skirt, "white")
        for finish in sorted({finish for finish, _ in groups}):
            color = colors.get(finish)
            material = (
                trimesh.visual.material.PBRMaterial(
                    name=f"墙面_微调_{finish}",
                    baseColorFactor=[*(round(c * 255) for c in color), 255],
                    roughnessFactor=0.75,
                    metallicFactor=0,
                )
                if color
                else None
            )
            if finish.startswith("material:"):
                material = wall_material(
                    finish.removeprefix("material:"), self.texture_root
                )
            if finish == BOUNDARY_GLASS:
                material = trimesh.visual.material.PBRMaterial(
                    name="阳台_清透玻璃", baseColorFactor=[183, 219, 223, 48],
                    alphaMode="BLEND", doubleSided=True,
                    roughnessFactor=0.12, metallicFactor=0,
                )
            # Explicit engine avoids runtime executable discovery. This removes
            # hidden coplanar caps at window-sill/lintel heights as well as seams.
            lower = groups.get((finish, False), [])
            upper = groups.get((finish, True), [])
            mesh = _union_wall_mesh(lower + upper)
            preview_parts = lower + retained.get(finish, [])
            preview = _union_wall_mesh(preview_parts) if preview_parts else None
            # The preview covers this entire finish. Install it once and hide
            # the remaining full-height pieces in the same cutaway pass.
            metadata = {
                "architecture_network": True,
                "boundary_glass": finish == BOUNDARY_GLASS,
                "wall_ids": [
                    w["id"]
                    for w in self.document["walls"]
                    if finish in {section_finish(w, 0), section_finish(w, w["height"] - 1e-6)}
                ],
                "wall_material": finish.removeprefix("material:")
                if finish.startswith("material:") else None,
                "cut_height": CUT_HEIGHT,
            }
            for index, part in enumerate(_wall_solids(mesh)):
                if index == 0:
                    cutaway = {
                        "cutaway_full": True,
                        "cutaway_geometry": {
                            "positions": preview.vertices.reshape(-1).tolist(),
                            "indices": preview.faces.reshape(-1).tolist(),
                        } if preview is not None else None,
                    }
                else:
                    cutaway = {"cutaway_upper": preview is not None}
                self.add(
                    "墙体_连续结构", part, "wall", material=material,
                    metadata={**metadata, **cutaway},
                )

    def build(self, output):
        doc = self.document
        from .sample_layers import add_presentation_layers
        add_presentation_layers(self)
        self.slab(
            "建筑基座",
            doc["outline"],
            -0.04,
            0.28,
            "base",
            metadata={"structure_kind": "outline"},
        )
        self.slab("未铺设地板的基层", doc["outline"], 0.015, 0.065, "stone")
        for room in doc["rooms"]:
            if not room.get("floor_enabled", True):
                continue
            finish = room.get("floor_finish", "default")
            if finish == "default" and room["kind"] in {
                "bathroom",
                "kitchen",
                "balcony",
            }:
                finish = "tile"
            material = (
                _material("floor", self.style, finish) if finish != "default" else None
            )
            if room.get("floor_material"):
                material = floor_material(room["floor_material"], self.texture_root)
            if room.get("floor_pattern") == "tiles":
                from .floor_tiling import tiled_material

                material = tiled_material(material or self.materials["floor"], room)
            self.slab(
                room["name"],
                room["polygon"],
                0.028,
                0.015,
                "floor",
                material,
                metadata={
                    "structure_kind": "room",
                    "room_id": room["id"],
                    "room_name": room["name"],
                    "room_type": room["kind"],
                    "floor_rotation": room.get("floor_rotation", 0),
                    "floor_scale": room.get("floor_scale", 1),
                    "floor_pattern": room.get("floor_pattern", "texture"),
                    "floor_tile_width": room.get("floor_tile_width", 0.6),
                    "floor_tile_depth": room.get("floor_tile_depth", 0.6),
                },
            )
        self.wall_network()
        add_boundary_frames(self)
        add_wall_surfaces(self, CUT_HEIGHT)
        for wall in doc["walls"]:
            a, b = wall["start"], wall["end"]
            dx, dz = b["x"] - a["x"], b["y"] - a["y"]
            length = math.hypot(dx, dz)
            angle = -math.atan2(dz, dx)
            cx, cz = (a["x"] + b["x"]) / 2, (a["y"] + b["y"]) / 2
            height = wall["height"]
            nx, nz = -dz / length, dx / length
            outline = Polygon([(p["x"], p["y"]) for p in doc["outline"]])
            step = wall["thickness"] / 2 + 0.15
            plus_inside = outline.contains(Point(cx + nx * step, cz + nz * step))
            minus_inside = outline.contains(Point(cx - nx * step, cz - nz * step))
            if plus_inside:
                nx, nz = -nx, -nz
            self.cut_metadata = {
                "wall_id": wall["id"],
                "cutaway_keep": wall.get("cutaway_keep", False),
                "wall_exterior": wall["exterior"]
                and not (plus_inside and minus_inside),
                "wall_normal": [nx, nz],
            }
            openings = sorted(
                (o for o in doc["openings"] if o["wall_id"] == wall["id"]),
                key=lambda o: o["offset"],
            )
            for opening in openings:
                self.cut_metadata = {
                    **self.cut_metadata,
                    "opening_index": doc["openings"].index(opening),
                    "opening_kind": opening["kind"],
                    "opening_glass": opening["kind"] == "window" or opening.get("door_material") == "glass",
                }
                if (opening.get("door_style", "hinged") != "hinged"
                        or opening.get("door_material", "wood") != "wood"
                        or opening.get("window_style", "fixed") != "fixed"
                        or opening.get("glass_type", "clear") != "clear"):
                    add_opening_variant(self, wall, opening)
                    continue
                start, end = opening["offset"], opening["offset"] + opening["width"]
                bottom = min(opening["bottom"], height)
                top = min(opening["bottom"] + opening["height"], height)
                if opening["kind"] == "door" and opening.get("door_leaf", True):
                    at_end = opening.get("hinge", "start") == "end"
                    offset = end if at_end else start
                    hx, hz = (
                        a["x"] + dx * offset / length - self.cx,
                        a["y"] + dz * offset / length - self.cz,
                    )
                    leaf_angle = (
                        angle
                        + (math.pi if at_end else 0)
                        + math.radians(opening.get("angle", 90))
                        * (1 if opening.get("swing", "left") == "left" else -1)
                    )
                    width = max(0.03, opening["width"] - 0.04)
                    self.architectural_box(
                        f"门扇_{wall['id']}",
                        [
                            hx + math.cos(leaf_angle) * width / 2,
                            opening["height"] / 2,
                            hz - math.sin(leaf_angle) * width / 2,
                        ],
                        [width, opening["height"] - 0.02, 0.035],
                        "wood",
                        leaf_angle,
                    )
                if opening["kind"] == "door":
                    for edge in [start, end]:
                        self.architectural_box(
                            "门套",
                            [
                                a["x"] + dx * edge / length - self.cx,
                                opening["height"] / 2,
                                a["y"] + dz * edge / length - self.cz,
                            ],
                            [0.045, opening["height"], wall["thickness"] + 0.025],
                            "white",
                            angle,
                        )
                    self.architectural_box(
                        "门楣",
                        [
                            a["x"] + dx * (start + end) / 2 / length - self.cx,
                            opening["height"] + 0.025,
                            a["y"] + dz * (start + end) / 2 / length - self.cz,
                        ],
                        [end - start + 0.05, 0.05, wall["thickness"] + 0.025],
                        "white",
                        angle,
                    )
                if opening["kind"] == "window" and top > bottom + 0.05:
                    t = (start + end) / 2 / length
                    px, pz = a["x"] + dx * t - self.cx, a["y"] + dz * t - self.cz
                    self.architectural_box(
                        "窗玻璃",
                        [px, (bottom + top) / 2, pz],
                        [end - start, top - bottom, 0.025],
                        "glass",
                        angle,
                    )
                    for level in [bottom, top]:
                        self.architectural_box(
                            "窗横框",
                            [px, level, pz],
                            [end - start + 0.035, 0.035, 0.07],
                            "white",
                            angle,
                        )
                    self.architectural_box(
                        "窗台石",
                        [px, bottom - 0.025, pz],
                        [end - start + 0.07, 0.05, wall["thickness"] + 0.10],
                        "stone",
                        angle,
                    )
                    for offset in (start, end, (start + end) / 2):
                        t = offset / length
                        self.architectural_box(
                            "窗框",
                            [
                                a["x"] + dx * t - self.cx,
                                (bottom + top) / 2,
                                a["y"] + dz * t - self.cz,
                            ],
                            [0.035, top - bottom, 0.065],
                            "white",
                            angle,
                        )
        for index, item in enumerate(doc["furniture"], 1):
            self.furniture(item, index)
        for fixture in doc.get("lights", []):
            self.part_metadata = {"fixture_owner_id": fixture["id"]}
            try:
                self.light_fixture(fixture)
            finally:
                self.part_metadata = None

        def extras(tree):
            for node in tree.get("nodes", []):
                meta = node.get("extras", {})
                index = meta.get("furniture_index")
                if isinstance(index, int) and 0 <= index < len(doc["furniture"]):
                    item = doc["furniture"][index]
                    meta["furniture_kind"] = item["kind"]
                    meta["furniture_name"] = item.get("name", "")
                    if item.get("placement_surface"):
                        meta["placement_surface"] = item["placement_surface"]
            apply_surface_optics(tree, self.texture_root)
            for material in tree.get("materials", []):
                name = material.get("name", "")
                if "normalTexture" in material:
                    finish = SURFACE_MATERIALS.get(
                        name.removeprefix("地板_素材_").removeprefix("墙面_素材_"), {}
                    )
                    material["normalTexture"]["scale"] = finish.get(
                        "normalStrength", 1.0 if name.startswith("家居系列_") else 0.18
                    )
                role = next(
                    (key for key, value in NAMES.items() if name.startswith(value)),
                    None,
                )
                if name in {"家居系列_linen", "家居系列_cream", "家居系列_sage"}:
                    role = "fabric"
                if name.startswith(("墙面_微调_", "墙面_素材_")):
                    role = "wall"
                elif name.startswith(("地板_微调_", "地板_素材_")):
                    role = "floor"
                category = {
                    "wall": "walls",
                    "floor": "floor",
                    "fabric": "fabric",
                    "accent": "fabric",
                }.get(role)
                if category:
                    material["extras"] = {"surface_category": category}

        output.mkdir(parents=True, exist_ok=True)
        (output / "model.glb").write_bytes(
            self.scene.export(file_type="glb", tree_postprocessor=extras)
        )
        report = {
            "mode": doc.get("furniture_mode", "library"),
            "engine": "trimesh",
            "total": len(doc["furniture"]),
            "matched": len(self.instances),
            "fallback": self.fallback,
            "instances": self.instances,
            "version": self.catalog["version"],
            "assets": self.asset_hashes,
        }
        (output / "furniture-report.json").write_text(
            json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8"
        )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--layout", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--asset-catalog", type=Path, required=True)
    parser.add_argument("--library-dir", type=Path)
    args = parser.parse_args()
    Builder(
        json.loads(args.layout.read_text(encoding="utf-8")),
        args.asset_catalog,
        args.library_dir,
    ).build(args.output)


if __name__ == "__main__":
    main()

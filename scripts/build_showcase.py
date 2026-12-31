"""Author the interactive first-visit apartment, using the existing GLB pipeline.

This is an explicitly designed sample, not an AI recognition result. No Blender
or downloaded models are required. Re-run to reproduce its model and metadata.
"""

import hashlib
import json
import math
import sys
from contextlib import contextmanager
from pathlib import Path

import numpy as np
import trimesh
from PIL import Image
from scipy.spatial import cKDTree
from shapely.geometry import Polygon
from shapely.geometry import box as rectangle

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
SHOWCASE_ID = "forest-home-v3"

from backend.app.glb_names import normalize_glb_names
from backend.app.architecture import validate_generated_structure
from backend.app.consistency import verify_export
from backend.app.glb_builder import CUT_HEIGHT, Builder, asset_surface, asset_tags
from backend.app.project_labels import project_label
from backend.app.quality import validate_generated_furnishing
from backend.app.schemas import Furnishing, Layout
from scripts.showcase_finishes import (
    cushion_mesh,
    lake_at_dusk,
    olive_tree,
    travertine_texture,
    vessel_mesh,
)
from scripts.showcase_garden import Garden
from scripts.showcase_textiles import (
    curtain_panel,
    draped_throw,
    sofa_triangles,
    upper_surface,
)
from tools.home_collection import surface_maps

MEDIA_CENTER = 4.25
PANEL_FACE = 5.86  # 40 mm of stone on the living-room face of the dividing wall.


def points(x0, z0, x1, z1):
    return [{"x": x, "y": z} for x, z in [(x0, z0), (x1, z0), (x1, z1), (x0, z1)]]


def white_layout(doc):
    # 目录水槽柜高度包含龙头，白模在台面之上另建龙头。
    furniture = [dict(item) for item in doc["furniture"]]
    for item in furniture:
        if item["kind"] == "counter":
            item.update(white_template="sinkCounter", height=.90)
    return {"outline": doc["outline"], "furniture": furniture}


def document(language="zh"):
    def label(key):
        return project_label(key, language)

    rooms = [
        ("kitchen", label("openKitchen"), "kitchen", (0.12, 0.12, 3.0, 2.4), "tile"),
        ("dining", label("diningRoom"), "dining", (3.0, 0.12, 5.88, 2.4), "oak"),
        ("living", label("livingRoom"), "living", (0.12, 2.4, 5.88, 7.08), "oak"),
        ("terrace", label("terrace"), "balcony", (0.12, 7.28, 5.88, 9.48), "tile"),
        ("bedroom", label("bedroom"), "bedroom", (6.12, 0.12, 9.48, 4.08), "oak"),
        ("study", label("study"), "study", (6.12, 4.28, 9.48, 5.8), "oak"),
        ("bath", label("bathroom"), "bathroom", (6.12, 6.0, 9.48, 8.48), "tile"),
    ]
    walls = [
        ("north", (0, 0), (9.6, 0), True, "cream"),
        ("west", (0, 0), (0, 7.18), True, "cream"),
        ("terrace_west", (0, 7.18), (0, 9.6), True, "cream"),
        ("terrace_east", (6, 8.6), (6, 9.6), True, "cream"),
        ("east", (9.6, 0), (9.6, 8.6), True, "cream"),
        ("south", (6, 8.6), (9.6, 8.6), True, "cream"),
        ("terrace_front", (0, 9.6), (6, 9.6), True, "cream"),
        ("spine", (6, 0), (6, 8.6), False, "cream"),
        ("bed_study", (6, 4.18), (9.6, 4.18), False, "cream"),
        ("study_bath", (6, 5.9), (9.6, 5.9), False, "cream"),
        ("terrace", (0, 7.18), (6, 7.18), False, "cream"),
    ]
    openings = []

    def opening(wall, kind, offset, width, bottom=0, height=2.35, **options):
        openings.append(
            {
                "wall_id": wall,
                "kind": kind,
                "offset": offset,
                "width": width,
                "bottom": bottom,
                "height": height,
                "door_leaf": False,
                **options,
            }
        )

    opening("north", "window", 0.55, 2.2, 1.1, 1.5)
    opening("north", "door", 3.15, 0.95)
    # The bed needs a solid headboard wall; daylight enters from its side.
    opening("east", "window", 0.55, 2.8, 0.5, 2.05)
    opening("west", "window", 2.85, 2.9, 0.45, 2.15)
    opening("east", "window", 4.44, 1.19, 0.88, 1.57)
    opening("east", "window", 6.22, 1.05, 1.55, 0.83, window_style="casement", glass_type="frosted")
    opening("spine", "door", 2.76, 0.90)
    opening("spine", "door", 4.84, 0.88, height=2.16)
    # Bathroom door stays on the indoor side of the terrace wall, opening into the dry zone.
    opening("spine", "door", 6.05, 0.94, height=2.16, door_leaf=True, hinge="end", swing="right")
    opening("terrace", "window", 0.65, 2.80, 0.06, 2.29)
    opening("terrace", "door", 3.60, 0.98, door_leaf=True, hinge="end", door_material="glass")
    furniture = []

    def item(kind, name, room, x, z, w, d, h, rotation=0, elevation=0):
        furniture.append(
            {
                "kind": kind,
                "name": name,
                "room_id": room,
                "x": x,
                "y": z,
                "width": w,
                "depth": d,
                "height": h,
                "rotation": rotation,
                "elevation": elevation,
            }
        )

    item("counter", label("sinkCounter"), "kitchen", 1.15, 0.51, 1.95, 0.65, 1.2)
    item("refrigerator", label("fridge"), "kitchen", 2.58, 0.53, 0.62, 0.72, 1.95)
    item("bed", label("linenBed"), "bedroom", 7.82, 1.55, 1.85, 2.2, 1.08)
    item("cabinet", label("dresser"), "bedroom", 7.82, 3.8, 1.6, 0.45, 0.76, 180)
    item("desk", label("desk"), "study", 9.08, 5.05, 1.3, 0.62, 0.76, 90)
    item("chair", label("deskChair"), "study", 8.3, 5.05, 0.52, 0.56, 0.85, 270)
    item("bookshelf", label("bookcase"), "study", 7.42, 4.49, 1.20, 0.38, 1.65)
    # Basin by the entry, toilet out of the direct sightline, and a wet zone at the far end.
    item("shower_walk_in", label("shower"), "bath", 8.87, 6.61, 1.14, 1.2, 2.1)
    item("sink", label("vanity"), "bath", 7.15, 6.26, 1.0, 0.5, 1.0)
    item("toilet", label("toilet"), "bath", 6.92, 8.13, 0.4, 0.68, 0.76, 180)
    item("sofa", label("sofa"), "living", 1.25, 4.6, 3.0, 1.02, 0.86, 270)
    item("armchair", label("armchair"), "living", 4.57, 3.62, 0.78, 0.8, 0.86, 35)
    item("tv_console", label("tvConsole"), "living", 5.61, MEDIA_CENTER, 1.08, 0.4, 0.48, 90)
    tv_depth = .10
    item("wall_television", label("tv"), "living", PANEL_FACE - tv_depth / 2,
         MEDIA_CENTER, .94, tv_depth, .54, 90, .875)
    # 窄餐区沿长向摆桌，椅子分居左右，避免北墙挤占拉椅空间。
    for z in [.93, 1.78]:
        item("chair", label("diningChair"), "dining", 3.72, z, 0.46, 0.5, 0.8, 270)
        item("chair", label("diningChair"), "dining", 5.1, z, 0.46, 0.5, 0.8, 90)
    # 落地绿植靠边摆放，留出床侧、拉椅区和露台门正前方的通道。
    item("plant", label("oliveTree"), "living", .65, 6.5, .55, .55, 1.75)
    item("plant", label("terraceTree"), "terrace", 5.30, 9.02, .82, .82, 1.8, elevation=.036)
    return {
        "title": label("sampleTitle"),
        "confidence": 1,
        "scale_note": label("sampleScale"),
        "warnings": [],
        "outline": [{"x": x, "y": z} for x, z in [
            (-0.12, -0.12), (9.72, -0.12), (9.72, 8.72),
            (6.12, 8.72), (6.12, 9.72), (-0.12, 9.72)]],
        "rooms": [
            {
                "id": id,
                "name": name,
                "kind": kind,
                "polygon": points(*bounds),
                "floor_finish": finish,
                **({"balcony_type": "open"} if kind == "balcony" else {}),
            }
            for id, name, kind, bounds, finish in rooms
        ],
        "walls": [
            {
                "id": id,
                "start": {"x": a[0], "y": a[1]},
                "end": {"x": b[0], "y": b[1]},
                "thickness": 0.24 if exterior else 0.2,
                "height": 0.32 if id.startswith("terrace_") else 2.8,
                "exterior": exterior,
                "cutaway_keep": id in {"north", "west"},
                "finish": finish,
            }
            for id, a, b, exterior, finish in walls
        ],
        "openings": openings,
        "lights": [],
        "furniture": furniture,
        "furniture_notes": [],
        "style": "natural",
        "furniture_mode": "library",
    }


def material(name, color, roughness=0.8, metal=0):
    return trimesh.visual.material.PBRMaterial(
        name=name,
        baseColorFactor=[*(round((c / 255) ** 2.2 * 255) for c in color), 255],
        roughnessFactor=roughness,
        metallicFactor=metal,
    )


def parquet_texture():
    """Seamless herringbone, authored at a believable scale with subtle grain."""
    y, x = np.mgrid[:1024, :1024]
    u, v = (x + y) / 64, (y - x) / 64
    a, b = np.floor(u).astype(int), np.floor(v).astype(int)
    horizontal = (a - b) % 8 < 4
    along, across = np.where(horizontal, u, v), np.where(horizontal, v, u)
    board = np.where(horizontal, b * 19 + (a - b) // 8, a * 23 + (b - a + 7) // 8)
    variation = np.sin(board * 78.233) * 0.035
    grain = np.sin(across * 95 + 0.4 * np.sin(along * 1.5)) * 0.012
    grain += np.sin(across * 238 + along * 3) * 0.005
    seams = (across % 1 < 0.014) | (
        np.where(horizontal, (a - b) % 8, (b - a + 7) % 8) == 0
    ) & (along % 1 < 0.014)
    factor = np.where(seams, 0.74, 1 + variation + grain)
    base = np.array([191, 165, 129])
    return Image.fromarray(np.clip(base * factor[..., None], 0, 255).astype(np.uint8))


def scanned_finish(target, family):
    """Reuse the library's licensed microtextures without changing the palette."""
    target.baseColorTexture, target.normalTexture, target.metallicRoughnessTexture = surface_maps(family)
    target.roughnessFactor = 1.0
    return target


class Showcase(Builder):
    def __init__(self, doc):
        super().__init__(doc, ROOT / "assets/furniture/catalog.json")
        self.materials["base"] = material("建筑_暖砂基座", [119, 113, 101])
        self.materials["fabric"] = material("软装_燕麦亚麻", [220, 211, 190], 0.95)
        self.materials["accent"] = material("软装_鼠尾草绿", [105, 126, 101], 0.94)
        self.materials["wood"] = material("木材_胡桃木", [100, 72, 48], 0.48)
        self.materials["stone"] = trimesh.visual.material.PBRMaterial(
            name="石材_细孔洞石", baseColorFactor=[255, 255, 255, 255],
            baseColorTexture=travertine_texture(), roughnessFactor=0.64, metallicFactor=0,
        )
        self.bronze = material("细节_古铜", [112, 95, 69], 0.34, 0.7)
        self.olive = material("细节_深橄榄", [67, 85, 63], 0.85)
        self.cream = material("软装_奶油绒", [237, 230, 213], 0.98)
        self.terracotta = material("软装_陶土", [173, 102, 70], 0.95)
        self.charcoal = material("细节_炭黑", [38, 43, 39], 0.45)
        self.paper = material("装饰_暖白纸", [242, 237, 222])
        self.materials["glass"] = trimesh.visual.material.PBRMaterial(
            name="玻璃_清透暖灰", baseColorFactor=[190, 210, 200, 32],
            alphaMode="BLEND", doubleSided=True, roughnessFactor=0.32, metallicFactor=0,
        )
        self.rug = material("软装_细织羊毛", [224, 215, 196], 1)
        self.cushion_olive = material("软装_苔绿亚麻靠垫", [109, 128, 96], 0.96)
        self.cushion_terracotta = material("软装_陶土亚麻靠垫", [174, 118, 87], 0.96)
        self.curtain_linen = material("软装_暖白亚麻窗帘", [232, 224, 208], .98)
        fabrics = (self.rug, self.materials["fabric"], self.materials["accent"],
                   self.cream, self.cushion_olive, self.cushion_terracotta, self.curtain_linen)
        for fabric in fabrics:
            scanned_finish(fabric, "fabric")
        scanned_finish(self.materials["wood"], "wood")
        self.scanned_materials = {id(m) for m in (*fabrics, self.materials["wood"])}
        self.soft_roles = {
            id(self.rug): "rug",
            id(self.curtain_linen): "curtain",
            id(self.cream): "upholstery",
            id(self.materials["fabric"]): "upholstery",
            id(self.materials["accent"]): "accent",
            id(self.cushion_olive): "accent",
            id(self.cushion_terracotta): "accent",
        }
        self.floor_finishes = {room["id"]: room["floor_finish"] for room in doc["rooms"]}
        self.parquet = trimesh.visual.material.PBRMaterial(
            name="地板_人字拼橡木",
            baseColorFactor=[255, 255, 255, 255],
            baseColorTexture=parquet_texture(),
            roughnessFactor=0.72, metallicFactor=0,
        )

    def furniture(self, item, number):
        """Use the authored Blender assets, with their actual bounds and materials."""
        kind = item["kind"]
        model = {
            ("dining", "chair"): "chair_windsor",
            ("bedroom", "cabinet"): "dresser_wide",
            ("living", "tv_console"): "tv_console_compact",
            ("kitchen", "counter"): "counter_sink",
        }.get((item["room_id"], kind), kind)
        if model not in self.asset_cache:
            asset = olive_tree() if kind == "plant" else trimesh.load(
                self.catalog_path.parent / "glb" / f"{model}.glb", force="scene")
            parts = []
            tags = asset_tags(asset)
            for index, node in enumerate(asset.graph.nodes_geometry):
                transform, geometry = asset.graph[node]
                key = f"showcase_{model}_{index}"
                mesh = asset.geometry[geometry].copy(include_cache=True)
                part = tags.get(node) or {}
                if kind == "wall_television" and part.get("finish_id") == "screen":
                    # Map the original glass face so the art follows the editable TV.
                    uv = (mesh.vertices[:, :2] - mesh.bounds[0, :2]) / mesh.extents[:2]
                    art = lake_at_dusk()
                    screen = trimesh.visual.material.PBRMaterial(
                        name="电视_暮色山湖", baseColorTexture=art, roughnessFactor=.24,
                        metallicFactor=.04, emissiveTexture=art, emissiveFactor=[.32, .32, .32],
                    )
                    mesh.visual = trimesh.visual.TextureVisuals(uv=uv, material=screen)
                self.scene.geometry[key] = mesh
                parts.append((key, transform, asset_surface(kind, part)))
            self.asset_cache[model] = (asset.bounds, parts)
        bounds, parts = self.asset_cache[model]
        extents = bounds[1] - bounds[0]
        origin = [(bounds[0, 0] + bounds[1, 0]) / 2, bounds[0, 1], (bounds[0, 2] + bounds[1, 2]) / 2]
        scale = np.diag([item["width"] / extents[0], item["height"] / extents[1], item["depth"] / extents[2], 1])
        placement = trimesh.transformations.translation_matrix(self.pos(item["x"], 0.035 + item.get("elevation", 0), item["y"]))
        rotation = trimesh.transformations.rotation_matrix(-math.radians(item["rotation"]), [0, 1, 0])
        normalize = trimesh.transformations.translation_matrix(-np.array(origin))
        for index, (key, transform, surfaces) in enumerate(parts):
            self.scene.graph.update(
                frame_to=f"陈设_{number}_{index}", geometry=key,
                matrix=placement @ rotation @ scale @ normalize @ transform,
                metadata={**surfaces, "room_id": item["room_id"], "furniture_index": number - 1,
                          "furniture_name": item["name"], "furniture_kind": kind,
                          "builtin_kind": kind, "catalog_kind": model},
            )
        self.instances.append({"kind": kind, "room_id": item["room_id"], "asset_id": "showcase_olive" if kind == "plant" else f"builtin_{model}", "dimensions": [item["width"], item["depth"], item["height"]]})

    @contextmanager
    def parts(self, **metadata):
        """Attach all geometry in a group to the same object or wall."""
        previous = self.part_metadata
        self.part_metadata = {**(previous or {}), **{k: v for k, v in metadata.items() if v is not None}}
        try:
            yield
        finally:
            self.part_metadata = previous

    def surface_tags(self, mat):
        tags = {}
        if id(mat) in self.scanned_materials:
            tags["normal_strength"] = 1.0
        if id(mat) in self.soft_roles:
            tags.update(surface_category="fabric", soft_role=self.soft_roles[id(mat)])
        return tags

    def add(self, name, mesh, role, transform=None, metadata=None, material=None):
        if role == "floor" and self.floor_finishes.get((metadata or {}).get("room_id")) == "oak":
            material = self.parquet
        tags = self.surface_tags(material or self.materials[role])
        if material and role in {"fabric", "accent"} and not tags.get("soft_role"):
            role = "fixed"
        super().add(name, mesh, role, transform, {**tags, **(self.part_metadata or {}), **(metadata or {})}, material)

    def attached_cutaway(self, wall_id):
        wall = next(w for w in self.document["walls"] if w["id"] == wall_id)
        return {"wall_id": wall_id, "cutaway_upper": not wall.get("cutaway_keep", False)}

    def pos(self, x, h, z):
        return [x - self.cx, h, z - self.cz]

    def block(
        self,
        name,
        x,
        z,
        w,
        d,
        h,
        level=0,
        role="wood",
        mat=None,
        radius=0.08,
        angle=0,
        metadata=None,
    ):
        radius = min(radius, w / 2 - 0.001, d / 2 - 0.001)
        shape = rectangle(
            -w / 2 + radius, -d / 2 + radius, w / 2 - radius, d / 2 - radius
        ).buffer(radius, quad_segs=6)
        mesh = trimesh.creation.extrude_polygon(shape, h, engine="earcut")
        mesh.apply_transform(
            trimesh.transformations.rotation_matrix(-math.pi / 2, [1, 0, 0])
        )
        transform = trimesh.transformations.rotation_matrix(angle, [0, 1, 0])
        transform[:3, 3] = self.pos(x, level, z)
        self.add(name, mesh, role, transform, material=mat, metadata=metadata)

    def orb(self, name, x, z, h, radii, role="fabric", mat=None):
        mesh = trimesh.creation.icosphere(subdivisions=3)
        mesh.apply_scale(radii)
        self.smooth_detail(name, mesh, x, z, h, mat or self.materials[role])

    def smooth_detail(self, name, mesh, x, z, height, mat, angle=0, *, uv=None, metadata=None):
        mesh.visual = trimesh.visual.TextureVisuals(
            uv=mesh.vertices[:, [0, 2]] if uv is None else uv, material=mat)
        # Trimesh exports cached normals by default. glTF falls back to flat
        # shading if NORMAL is absent, even for an indexed, closed soft mesh.
        _ = mesh.vertex_normals
        transform = trimesh.transformations.rotation_matrix(angle, [0, 1, 0])
        transform[:3, 3] = self.pos(x, height, z)
        self.scene.add_geometry(mesh, node_name=name, geom_name=name, transform=transform,
                                metadata={"decoration_kind": "showcase_detail", **self.surface_tags(mat), **(self.part_metadata or {}), **(metadata or {})})

    def cushion(self, name, x, z, height, radii, mat, angle=0, *, lean=0, support=None):
        mesh = cushion_mesh(radii)
        plane = [axis for axis in range(3) if axis != int(np.argmin(radii))]
        # Fabric follows the broad face, including height on upright cushions.
        uv = mesh.vertices[:, plane] / 0.25
        if lean:
            mesh.apply_transform(trimesh.transformations.rotation_matrix(lean, [0, 0, 1]))
        if support is not None:
            posed = mesh.vertices @ trimesh.transformations.rotation_matrix(angle, [0, 1, 0])[:3, :3].T
            underside = posed[posed[:, 1] < posed[:, 1].min() + 0.04]
            normals = mesh.vertex_normals @ trimesh.transformations.rotation_matrix(angle, [0, 1, 0])[:3, :3].T
            back = posed[(normals[:, 0] < -0.55) & (posed[:, 1] > posed[:, 1].min() + 0.09)]
            # Fit both contacts: an upright cushion also needs a backrest, not
            # just one low point touching the seat while standing in mid-air.
            for iteration in range(3):
                points = underside[:, [0, 2]] + [x - self.cx, z - self.cz]
                heights = upper_surface(support, points)
                if not np.isfinite(heights).all():
                    raise ValueError(f"{name} 未完整落在沙发支撑面内")
                height = float(np.max(heights - underside[:, 1]) + 0.002)
                if iteration == 2 or not lean:
                    break
                world_back = back + [x - self.cx, height, z - self.cz]
                backrest = upper_surface(support[:, :, [1, 0, 2]], world_back[:, [1, 2]])
                valid = np.isfinite(backrest)
                if not valid.any():
                    raise ValueError(f"{name} 未找到沙发靠背支撑")
                x += float(np.max(backrest[valid] + 0.003 - world_back[valid, 0]))
        self.smooth_detail(name, mesh, x, z, height, mat, angle, uv=uv)

    def disc(self, name, x, z, radius, h, level, role="stone", metadata=None):
        self.cylinder(
            name, self.pos(x, level + h / 2, z), radius, h, role, metadata=metadata
        )

    def lamp(self, identifier, name, x, z, elevation, radius, lumens, *, cast_shadow=False):
        shade = material("灯具_磨砂暖光", [247, 229, 194], 0.65)
        shade.emissiveFactor = [0.8, 0.52, 0.24]
        self.sphere(
            name,
            self.pos(x, elevation, z),
            [radius, radius * 0.8, radius],
            "white",
            metadata={
                "fixture_id": identifier,
                "fixture_kind": "floor_lamp",
                "fixture_lumens": lumens,
                "fixture_temperature": 3000,
                "fixture_enabled": True,
                "fixture_visual_placeholder": True,
                "fixture_cast_shadow": cast_shadow,
            },
            material=shade,
        )

    def media_wall(self):
        # Keep the panel clear of the skirting and the casings of both doorways.
        center = MEDIA_CENTER
        face = PANEL_FACE
        bottom, height = .12, 1.58
        wall = {"wall_id": "spine", "room_id": "living"}
        self.block("tv_backdrop", face + .02, center, .04, 1.12, height, bottom,
                   "stone", radius=.005, metadata=wall)
        for side in (-1, 1):
            self.block("电视墙古铜嵌条", face - .002, center + side * .49, .004, .005,
                       height, bottom, "metal", self.bronze, .001, metadata=wall)
            for offset in (.506, .526, .546):
                self.block("walnut_slats", face - .009, center + side * offset, .018, .015,
                           height, bottom, "wood", radius=.003, metadata=wall)
                # Rotate the horizontal wood scan to run down each upright.
                slat = self.scene.geometry[f"walnut_slats_{self.node_index}"]
                slat.visual.uv = slat.visual.uv[:, ::-1] + [0, side * offset]

        grille = scanned_finish(material("音响_石墨织网", [63, 64, 60]), "fabric")
        self.scanned_materials.add(id(grille))
        self.block("壁挂音响机身", face - .035, center, .07, .72, .063, .703,
                   "dark", self.charcoal, .021, metadata=wall)
        self.block("壁挂音响织网", face - .071, center, .006, .68, .055, .707,
                   "fabric", grille, .002, metadata=wall)
        self.block("壁挂音响古铜铭牌", face - .075, center + .283, .002, .036,
                   .009, .73, "metal", self.bronze, 0, metadata=wall)

    def decorate(self):
        self.architectural_details()
        # Soft, rounded lounge anchors the entire apartment composition.
        with self.parts(sample_object_id="living_rug", soft_role="rug"):
            self.block(
                "羊毛圆角地毯", 2.9, 4.55, 4.4, 3.55, 0.018, 0.05, "fabric", self.rug, 0.3
            )
            for z in [2.9, 6.2]:
                self.block("地毯细织镶边", 2.9, z, 3.82, 0.025, 0.003, 0.07, "fabric", self.cream, 0.008)
        # Preserve shared vertices and continuous UVs: architectural add() splits
        # every face and would turn soft cloth into a faceted sheet.
        sofa = next(i for i, item in enumerate(self.document["furniture"]) if item["kind"] == "sofa")
        sofa_support = sofa_triangles(self.scene)
        cloth, uv = draped_throw(sofa_support, self.cx, self.cz)
        throw = material("软装_鼠尾草针织毯", [139, 153, 132], 1)
        scanned_finish(throw, "fabric")
        cloth.visual = trimesh.visual.TextureVisuals(uv=uv, material=throw)
        _ = cloth.vertex_normals
        self.scene.add_geometry(cloth, node_name="sofa_throw", geom_name="sofa_throw",
                                metadata={"decoration_kind": "sofa_throw", "attachment_index": sofa,
                                          "surface_category": "fabric", "soft_role": "accent", "normal_strength": 1.0})
        # Independent ottoman: real legs and frame, with an upholstered cushion.
        with self.parts(sample_object_id="ottoman"):
            for x in [1.97, 2.73]:
                for z in [5.61, 6.09]:
                    self.block("脚凳实木支腿", x, z, .055, .055, .20, .07, "wood", radius=.012)
            self.block("脚凳承托框", 2.35, 5.85, .96, .66, .09, .23, "wood", radius=.045)
            self.cushion("ottoman_cushion", 2.35, 5.85, .395, [.52, .08, .37], self.cream)
        with self.parts(attachment_index=sofa):
            self.cushion("olive_pillow", 1.28, 3.65, 0.73, [0.075, 0.23, 0.23], self.cushion_olive,
                         0.08, lean=0.18, support=sofa_support)
            self.cushion("clay_pillow", 1.28, 5.55, 0.73, [0.075, 0.23, 0.24], self.cushion_terracotta,
                         -0.10, lean=0.15, support=sofa_support)
        with self.parts(sample_object_id="coffee_table"):
            self.disc("洞石茶几桌脚", 3.08, 4.68, 0.32, 0.32, 0.06)
            self.block(
                "洞石椭圆茶几", 3.08, 4.68, 1.35, 0.95, 0.10, 0.38, "stone", radius=0.43
            )
        with self.parts(sample_object_id="side_table"):
            self.disc("胡桃边几底座", 3.9, 5.4, 0.21, 0.26, 0.06, "wood")
            self.disc("胡桃边几桌面", 3.9, 5.4, 0.36, 0.055, 0.32, "wood")
        self.media_wall()
        # An island, ribbed base and stone countertop create a second focal point.
        with self.parts(sample_object_id="island"):
            self.block("岛台胡桃底座", 1.72, 1.95, 2.25, 0.7, 0.82, 0.06, radius=0.07)
            self.block(
                "岛台洞石台面", 1.72, 1.95, 2.45, 0.86, 0.075, 0.88, "stone", radius=0.12
            )
            for x in np.linspace(0.65, 2.8, 30):
                self.block(
                    "岛台竖向细槽", x, 2.306, 0.023, 0.022, 0.73, 0.12, "wood", radius=0.008
                )
            self.block("岛台嵌入电磁炉", 1.12, 1.95, .66, .48, .012, .956,
                       "dark", self.charcoal, .025)
            for x in [.96, 1.28]:
                ring = trimesh.creation.annulus(r_min=.094, r_max=.096, height=.001, sections=48)
                ring.apply_transform(trimesh.transformations.rotation_matrix(-math.pi / 2, [1, 0, 0]))
                self.smooth_detail(f"电磁炉炉圈_{x}", ring, x, 1.95, .969, self.bronze)
            self.block("岛台下吸排烟口", 1.12, 1.68, .56, .035, .008, .957,
                       "dark", self.charcoal, .008)
        # Oval dining table and four chairs, all with space to pull out.
        with self.parts(sample_object_id="dining_table"):
            self.block("椭圆餐桌", 4.58, 1.36, 1.85, 0.8, 0.075, 0.74, "wood", radius=0.39)
            for x in [4.15, 5.0]:
                self.disc("餐桌柱脚", x, 1.36, 0.17, 0.69, 0.05, "wood")
                for z in [1.14, 1.58]:
                    self.disc("亚麻餐垫", x, z, 0.17, 0.005, 0.815, "fabric")
                    self.disc("手作陶瓷餐盘", x, z, 0.12, 0.012, 0.820, "white")
                    self.disc("餐盘内沿", x, z, 0.095, 0.004, 0.832, "stone")
                    self.disc("早餐咖啡杯", x + 0.22, z, 0.037, 0.06, 0.815, "white")
        # Restrained bedding, bedside objects, rugs and layered drapery.
        with self.parts(**self.attached_cutaway("north"), soft_role="keep"):
            self.box("art_dining_frame", self.pos(4.8, 1.72, 0.15), [1.1, 1.35, 0.05], "wood")
            self.box(
                "art_dining_canvas",
                self.pos(4.8, 1.72, 0.18),
                [1.02, 1.27, 0.012],
                "fabric",
                material=self.paper,
            )
            self.orb(
                "陶土色块", 4.68, 0.195, 1.91, [0.27, 0.31, 0.009], mat=self.terracotta
            )
            self.box("画作苔绿色块", self.pos(4.95, 1.5, 0.2), [0.38, 0.5, 0.008], "accent", metadata={"soft_role": "keep"})
            self.box("画作竖线", self.pos(4.66, 1.47, 0.21), [0.025, 0.46, 0.008], "dark")
        with self.parts(sample_object_id="bedroom_rug", soft_role="rug"):
            self.block(
                "主卧地毯", 7.82, 2.25, 2.55, 2.4, 0.015, 0.035, "fabric", self.rug, 0.12
            )
        for x in [6.58, 9.05]:
            self.disc("床头木墩", x, 0.75, 0.25, 0.455, 0.035, "wood")
            self.disc("床头台灯黄铜底座", x, 0.75, 0.07, 0.025, 0.49, "metal")
            self.block("床头台灯细杆", x, 0.75, 0.012, 0.012, 0.15, 0.515,
                       "metal", self.bronze, 0.004)
            glow = material("灯具_床头亚麻柔光", [245, 226, 191], 0.9)
            glow.emissiveFactor = [1, 0.7, 0.4]
            self.block(f"床头亚麻灯罩_{x}", x, 0.75, 0.27, 0.27, 0.14, 0.62,
                       "white", glow, 0.12, metadata={
                           "fixture_id": f"bedside_{x}", "fixture_kind": "table_lamp",
                           "fixture_lumens": 105, "fixture_temperature": 2700,
                           "fixture_enabled": True, "fixture_visual_placeholder": False,
                           "fixture_cast_shadow": False})
        self.window_curtains("bedroom", 9.37, .44, 3.68, wall_id="east")
        self.signature_details()
        Garden(self).build()
        # Small decor is modelled at real scale, not painted into a preview.
        for owner, x, z, h in [
            ("coffee_table", 3.2, 4.65, 0.48),
            ("dining_table", 4.7, 1.4, 0.815),
            (None, 8.85, 5.62, 0.795),
        ]:
            with self.parts(sample_object_id=owner):
                vase = vessel_mesh()
                vase.apply_scale(.65)
                vase.apply_transform(trimesh.transformations.rotation_matrix(-math.pi / 2, [1, 0, 0]))
                self.smooth_detail(f"手作细颈花器_{x}", vase, x, z, h, self.paper)
                for index, (dx, dz) in enumerate([(-.07, .02), (.04, .02), (0, -.06)]):
                    stem = trimesh.creation.cylinder(radius=.0015, sections=6,
                        segment=[[0, .12, 0], [dx, .32 + index * .025, dz]])
                    self.smooth_detail(f"花器细枝_{x}_{index}", stem, x, z, h, self.olive)
                    for t in [.65, .85, 1]:
                        self.orb(f"花器小叶_{x}_{index}_{t}", x + dx * t, z + dz * t,
                                 h + (.32 + index * .025) * t, [.022, .045, .006], mat=self.olive)
        with self.parts(sample_object_id="coffee_table"):
            for i in range(3):
                self.block(
                    "茶几画册",
                    2.85,
                    4.75,
                    0.28,
                    0.2,
                    0.018,
                    0.48 + i * 0.018,
                    "fabric",
                    self.paper if i % 2 else self.terracotta,
                    0.008,
                    i * 0.08,
                )
        with self.parts(sample_object_id="side_table"):
            self.disc("托盘", 3.9, 5.4, 0.17, 0.018, 0.375, "metal")
            self.disc("咖啡杯", 3.9, 5.4, 0.045, 0.065, 0.393, "white")
        # Proper fixtures; the bulbs remain inside the shades rather than hanging bare.
        for x in [1.15, 2.25]:
            self.lamp(f"island_{x}", f"岛台玻璃吊灯_{x}", x, 1.95, 2.05, 0.17, 290)
            self.block(
                "吊灯黄铜吊杆",
                x,
                1.95,
                0.012,
                0.012,
                0.42,
                2.2,
                "metal",
                radius=0.004,
                metadata={"fixture_visual_placeholder": True},
            )
        self.lamp("dining_pendant", "餐桌纸灯", 4.43, 1.36, 2.18, 0.32, 450, cast_shadow=True)
        self.block("餐桌吊线", 4.43, 1.36, .008, .008, .39, 2.41,
                   "metal", self.bronze, .002, metadata={"fixture_visual_placeholder": True})
        self.lamp("study_lamp", "书房台灯", 9.1, 4.75, 1.08, 0.12, 240, cast_shadow=True)
        self.lamp("bath_mirror", "浴室镜前灯", 7.15, 6.15, 1.94, 0.10, 240)
        # 桌面和餐具使用同一刚体变换，外观细节完整保留。
        pivot = self.pos(4.58, 0, 1.36)
        pose = trimesh.transformations.translation_matrix([-.15, 0, 0]) @ trimesh.transformations.rotation_matrix(-math.pi / 2, [0, 1, 0], point=pivot)
        metadata = {child: edge.get("metadata", {}) for (_, child), edge in self.scene.graph.transforms.edge_data.items()}
        for node in list(self.scene.graph.nodes_geometry):
            if metadata.get(node, {}).get("sample_object_id") == "dining_table":
                transform, geometry = self.scene.graph[node]
                self.scene.graph.update(frame_to=node, geometry=geometry, matrix=pose @ transform, metadata=metadata.get(node, {}))

    def window_curtains(self, name, x, start, end, *, wall_id):
        # Track is physically attached above the window; curtains clear the floor.
        metadata = self.attached_cutaway(wall_id)
        self.block(f"{name}_curtain_track", x, (start + end) / 2, .075, end - start + .64,
                   .025, 2.65, "white", self.paper, .008, metadata=metadata)
        for index, z in enumerate([start, end]):
            mesh, uv = curtain_panel(mirror=bool(index))
            self.smooth_detail(f"{name}_curtain_panel_{index + 1}", mesh, x, z, .075,
                               self.curtain_linen, math.pi / 2, uv=uv, metadata=metadata)
            # Keep the original intact for the full view. A closed lower
            # section follows the same horizontal cut as its supporting wall.
            if metadata["cutaway_upper"]:
                origin = [0, CUT_HEIGHT - .075, 0]
                textured = mesh.slice_plane(origin, [0, -1, 0], cap=False)
                lower = mesh.slice_plane(origin, [0, -1, 0], cap=True)
                distance, nearest = cKDTree(textured.vertices).query(lower.vertices)
                if distance.max() > 1e-7:
                    raise ValueError("窗帘剖切纹理顶点不匹配")
                self.smooth_detail(f"{name}_curtain_cutaway_{index + 1}", lower, x, z, .075,
                                   self.curtain_linen, math.pi / 2,
                                   uv=textured.visual.uv[nearest],
                                   metadata={"wall_id": wall_id, "cutaway_only": True})
            # Small hanging tabs join the gathered header to its track.
            for dz in np.linspace(-.24, .24, 6):
                self.block(f"{name}_curtain_hook_{index}_{dz:.2f}", x, z + dz, .012, .009,
                           .025, 2.642, "white", self.paper, .003, metadata=metadata)

    def architectural_details(self):
        # Individual planks, seams and folds give the model detail at every zoom.
        # Curtains frame the living-room window without covering the view.
        self.window_curtains("living", .25, 2.79, 5.89, wall_id="west")
        # Low headboard panelling stays readable in both cutaway and full views.
        self.block("主卧整幅软包背景", 7.8, 0.2, 3.08, 0.06, 0.95, 0.12, "accent", radius=0.02)
        for x in np.linspace(6.35, 9.25, 20):
            self.block("床头细木格栅", float(x), 0.24, 0.018, 0.026, 0.89, 0.15, "wood", radius=0.006)
        # Kitchen backsplash and a visible appliance complete the cooking zone.
        self.block("厨房洞石挡水", 1.16, 0.14, 1.98, 0.035, 0.17, 0.93, "stone", radius=0.008)
        # Quiet relief artwork sits on the new solid bedroom wall.
        with self.parts(**self.attached_cutaway("north"), soft_role="keep"):
            self.block("art_bedroom_frame", 7.8, .15, 1.42, .055, .62, 1.57, "wood", radius=.012)
            self.block("art_bedroom_canvas", 7.8, .183, 1.36, .018, .56, 1.60,
                       "fabric", self.paper, .006)
            for index, (x, height, width) in enumerate([(7.45, .25, .18), (7.70, .36, .22), (8.01, .30, .28), (8.31, .19, .15)]):
                self.orb(f"art_bedroom_relief_{index}", x, .20, 1.82, [width / 2, height / 2, .012],
                         mat=self.olive if index == 1 else self.rug)
        self.block("咖啡机机身", 1.92, 0.49, 0.25, 0.24, 0.28, 0.935, "dark", self.charcoal, 0.025)
        self.block("咖啡机金属前面板", 1.92, 0.617, 0.2, 0.016, 0.18, 1.02, "metal", radius=0.006)
        self.disc("咖啡机杯子", 1.92, 0.65, 0.035, 0.065, 0.935, "white")
        # Two slim picture ledges add depth to the wall above the sofa.
        with self.parts(**self.attached_cutaway("west"), soft_role="keep"):
            for z in [6.13, 6.6]:
                self.block("art_living_frame", 0.16, z, 0.055, 0.37, 0.55, 1.35, "wood", radius=0.008)
                self.block("art_living_canvas", 0.191, z, 0.012, 0.32, 0.50, 1.375, "fabric", self.paper, 0.004)
                self.orb("art_living_accent", 0.202, z, 1.65, [0.008, 0.17, 0.1], "accent")
        # The hand towel and soap bottle sit on the vanity top at 0.791 m.
        self.block("浴室棉麻脚垫", 8.87, 7.56, 0.72, 0.46, 0.014, 0.039, "fabric", self.cream, 0.06)
        self.block("vanity_towels", 6.75, 6.36, .13, .18, .025, .791, "fabric", self.cream, .02)
        self.disc("vanity_bottle", 6.73, 6.12, .028, .10, .791, "white")
        # Concealed warm strips are actual fixtures, not isolated floating bulbs.
        for identifier, name, x, z, width, depth, height, lumens in [
            ("bed_strip", "床头氛围灯带", 7.8, 0.245, 2.9, 0.016, 1.08, 160),
            ("tv_strip", "电视柜氛围灯带", 5.6, 4.25, 0.016, 0.98, 0.15, 90),
        ]:
            glow = material(name, [255, 224, 175])
            glow.emissiveFactor = [1, 0.66, 0.32]
            self.block(name, x, z, width, depth, 0.012, height, "white", glow, 0.003,
                       metadata={"fixture_id": identifier, "fixture_kind": "floor_lamp", "fixture_lumens": lumens,
                                 "fixture_temperature": 2700, "fixture_enabled": True,
                                 "fixture_visual_placeholder": False, "fixture_cast_shadow": False})

    def signature_details(self):
        # Open garden terrace: low stone plinth, clear glazing and fine bronze rails.
        # Real walls stay in document(); these transparent panels are finish details.
        glass = self.materials["glass"]
        for index in range(5):
            x = 0.12 + (index + 0.5) * 1.152
            self.block(f"露台清透玻璃_{index}", x, 9.6, 1.132, 0.016, 0.76, 0.33,
                       "glass", glass, 0.004)
        self.block("露台古铜扶手", 3.0, 9.6, 5.98, 0.035, 0.035, 1.09,
                   "metal", self.bronze, 0.009)
        self.block("露台侧面玻璃", 0, 8.4, 0.016, 2.34, 0.76, 0.33,
                   "glass", glass, 0.004)
        self.block("露台侧面扶手", 0, 8.4, 0.035, 2.4, 0.035, 1.09,
                   "metal", self.bronze, 0.009)
        self.block("露台东侧玻璃", 6, 9.1, 0.016, 0.96, 0.76, 0.33,
                   "glass", glass, 0.004)
        self.block("露台东侧扶手", 6, 9.1, 0.035, 1.0, 0.035, 1.09,
                   "metal", self.bronze, 0.009)
        for x in [0.08, 1.25, 2.42, 3.59, 4.76, 5.92]:
            self.block("栏杆古铜细立柱", x, 9.6, 0.022, 0.026, 0.79, 0.32,
                       "metal", self.bronze, 0.006)
        for x in [0.28, 5.72]:
            self.block("庭院矮灯底座", x, 7.5, 0.10, 0.10, 0.34, 0.05,
                       "metal", self.charcoal, 0.015)
            glow = material("灯具_庭院柔光", [255, 232, 189])
            glow.emissiveFactor = [1, 0.68, 0.32]
            self.block(f"庭院灯_{x}", x, 7.5, 0.075, 0.075, 0.09, 0.30,
                       "white", glow, 0.01, metadata={
                           "fixture_id": f"garden_{x}", "fixture_kind": "floor_lamp",
                           "fixture_lumens": 85, "fixture_temperature": 2700,
                           "fixture_enabled": True, "fixture_visual_placeholder": False,
                           "fixture_cast_shadow": False})
        # Same refined fixture as the library and generated homes.
        self.light_fixture({
            "id": "reading_lamp", "kind": "floor_lamp", "name": "亚麻阅读落地灯",
            "x": .55, "y": 2.48, "elevation": 1.5, "lumens": 420,
            "temperature": 2700, "enabled": True, "cast_shadow": False,
        })
        # Stone vanity backsplash and an actual reflective, round-topped mirror.
        self.block("浴室洞石背墙", 7.15, 6.012, 1.16, 0.022, 1.78, 0.12,
                   "stone", radius=0.01, metadata={"cutaway_upper": True})
        from shapely.geometry import Point
        arch = rectangle(-0.32, 0, 0.32, 0.55).union(Point(0, 0.55).buffer(0.32, quad_segs=24))
        mirror = trimesh.creation.extrude_polygon(arch, 0.012, engine="earcut")
        mirror_mat = material("镜面_暖银", [210, 220, 214], 0.11, 0.94)
        self.add("浴室拱形镜", mirror, "metal",
                 trimesh.transformations.translation_matrix(self.pos(7.15, 1.06, 6.029)),
                 material=mirror_mat, metadata={"cutaway_upper": True})
        # The leaf is fixed open against the south jamb in this presentation.
        for side in [-1, 1]:
            self.block("浴室门把手底座", 6.81, 6.99 + side * .022, .045, .012, .05, 1.0,
                       "metal", self.bronze, .004)
            self.block("浴室门把手握杆", 6.87, 6.99 + side * .047, .14, .027, .024, 1.012,
                       "metal", self.bronze, .01)
            self.block("浴室门把手连轴", 6.81, 6.99 + side * .038, .022, .039, .023, 1.012,
                       "metal", self.bronze, .006)
        # Sculpted ceramic accents, authored geometry instead of flat colour blocks.
        for name, x, z, height in [("岛台手作花瓶", 1.8, 1.95, 0.955),
                                   ("床尾陶器", 7.42, 3.78, 0.795)]:
            vase = vessel_mesh()
            vase.apply_transform(trimesh.transformations.rotation_matrix(-math.pi / 2, [1, 0, 0]))
            self.smooth_detail(name, vase, x, z, height, self.terracotta)
        # Kitchen thin brass toe-kick and bookshelf accents give depth at close range.
        with self.parts(sample_object_id="island"):
            self.block("岛台铜色踢脚", 1.72, 2.295, 2.08, 0.018, 0.035, 0.09,
                       "metal", self.bronze, 0.006)
        self.block("书房皮革桌垫", 9.08, 4.98, 0.47, 0.76, 0.006, 0.795,
                   "fabric", self.olive, 0.025)
        self.block("书房合上的画册", 9.05, 5.52, 0.25, 0.19, 0.025, 0.795,
                   "fabric", self.paper, 0.008, angle=0.08)

    def export(self, output):
        def extras(tree):
            normalize_glb_names(tree)
            tree.setdefault("extras", {})["showcase"] = SHOWCASE_ID
            for node in tree.get("nodes", []):
                if "mesh" not in node:
                    continue
                tags = node.get("extras", {})
                for part in tree["meshes"][node["mesh"]]["primitives"]:
                    if "material" not in part:
                        continue
                    mat = tree["materials"][part["material"]]
                    if "surface_category" in tags:
                        mat.setdefault("extras", {})["surface_category"] = tags["surface_category"]
                    if "normalTexture" in mat:
                        mat["normalTexture"]["scale"] = tags.get("normal_strength", 0.12)

        output.write_bytes(
            self.scene.export(file_type="glb", tree_postprocessor=extras)
        )


if __name__ == "__main__":
    output = ROOT / "data" / "showcase"
    output.mkdir(parents=True, exist_ok=True)
    doc = document()
    layout = Layout.model_validate(
        {k: v for k, v in doc.items() if k in Layout.model_fields}
    )
    validate_generated_structure(layout)
    validate_generated_furnishing(Furnishing(items=doc["furniture"], notes=[]), layout)
    scene = Showcase(doc)
    scene.build(output)
    scene.decorate()
    path = ROOT / f"public/models/{SHOWCASE_ID}.glb"
    candidate = output / "showcase.glb"
    scene.export(candidate)
    proof = verify_export(doc, candidate)
    path.write_bytes(candidate.read_bytes())
    layout_path = ROOT / f"public/models/{SHOWCASE_ID}-layout.json"
    layout_path.write_text(json.dumps(white_layout(doc), ensure_ascii=False), encoding="utf-8")
    metadata = {
        "id": SHOWCASE_ID,
        "title": doc["title"],
        "area": round(Polygon(
            [(p["x"], p["y"]) for p in doc["outline"]]).area, 1),
        "room_count": len(doc["rooms"]),
        "source": "authored_sample",
        "model_url": f"/models/{SHOWCASE_ID}.glb",
        "layout_url": f"/models/{layout_path.name}",
        "revision": hashlib.sha256(candidate.read_bytes()).hexdigest()[:12],
        "description": "柚木花园会客厅 · 洞石与胡桃木 · 自然织物 · 温润光影",
        "geometry_verified": proof["geometry_verified"],
        "furniture_version": json.loads((ROOT / "assets/furniture/catalog.json").read_text(encoding="utf-8"))["version"],
    }
    (ROOT / f"public/models/{SHOWCASE_ID}.json").write_text(
        json.dumps(metadata, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    (ROOT / "frontend/src/showcase.json").write_text(
        json.dumps(metadata, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    (output / "layout.json").write_text(
        json.dumps(doc, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    (output / "consistency.json").write_text(
        json.dumps(proof, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(json.dumps({**metadata, "bytes": path.stat().st_size}, ensure_ascii=False))

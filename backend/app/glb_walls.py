"""Generate and merge wall sections, keeping cutaway meshes watertight."""

import math

import numpy as np
import trimesh
from shapely import set_precision
from shapely.ops import unary_union

from backend.app.surface_materials import (
    wall_material,
)

from .architecture import (
    BOUNDARY_GLASS,
    section_finish,
    wall_footprint,
    wall_sections,
)

CUT_HEIGHT = 1.2
WALL_GRID_METERS = 1e-6


def _wall_solids(mesh):
    # At a mixed-finish T-junction, two solids can share an edge but no face.
    # Export them separately so GLB vertex welding cannot join their four faces.
    if not mesh.is_volume:
        parts = mesh.split(only_watertight=False, repair=False)
        if (
            len(parts) > 1
            and sum(len(part.faces) for part in parts) == len(mesh.faces)
            and all(part.is_volume for part in parts)
        ):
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


def build_wall_network(builder):
    """Union the wall footprint before extrusion, including L/T corners."""
    colors = {
        "white": (0.88, 0.89, 0.85),
        "cream": (0.84, 0.78, 0.66),
        "sage": (0.52, 0.63, 0.49),
        "gray": (0.51, 0.56, 0.57),
    }
    groups = {}
    backdrop = set_precision(
        unary_union(
            [
                wall_footprint(w)
                for w in builder.document["walls"]
                if w.get("cutaway_keep")
            ]
        ),
        WALL_GRID_METERS,
    )
    retained = {}
    for bottom, top, finish, shape in wall_sections(builder.document, CUT_HEIGHT):
        # Close sub-micrometre slits between nominally coincident wall edges
        # before extrusion, while the reference sections retain full precision.
        shape = set_precision(shape, WALL_GRID_METERS)
        if bottom >= CUT_HEIGHT and not backdrop.is_empty:
            kept = shape.intersection(backdrop)
            pieces = (
                [kept] if kept.geom_type == "Polygon" else getattr(kept, "geoms", [])
            )
            for piece in pieces:
                if piece.geom_type != "Polygon" or piece.area < 1e-8:
                    continue
                part = trimesh.creation.extrude_polygon(
                    piece.simplify(1e-7, preserve_topology=True),
                    top - bottom,
                    engine="earcut",
                )
                part.apply_transform(
                    trimesh.transformations.rotation_matrix(math.pi / 2, [1, 0, 0])
                )
                part.apply_translation([-builder.cx, top, -builder.cz])
                retained.setdefault(finish, []).append(part)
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
            mesh.apply_translation([-builder.cx, top, -builder.cz])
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
                        trimesh.transformations.rotation_matrix(math.pi / 2, [1, 0, 0])
                    )
                    skirt.apply_translation([-builder.cx, 0.115, -builder.cz])
                    builder.add(
                        "skirting",
                        skirt,
                        "white",
                        metadata={"structure_kind": "skirting"},
                    )
    for finish in sorted({finish for finish, _ in groups}):
        color = colors.get(finish)
        material = (
            trimesh.visual.material.PBRMaterial(
                name=f"wall_finish_{finish}",
                baseColorFactor=[*(round(c * 255) for c in color), 255],
                roughnessFactor=0.75,
                metallicFactor=0,
            )
            if color
            else None
        )
        if finish.startswith("material:"):
            material = wall_material(
                finish.removeprefix("material:"), builder.texture_root
            )
        if finish == BOUNDARY_GLASS:
            material = trimesh.visual.material.PBRMaterial(
                name="balcony_glass",
                baseColorFactor=[183, 219, 223, 48],
                alphaMode="BLEND",
                doubleSided=True,
                roughnessFactor=0.12,
                metallicFactor=0,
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
                for w in builder.document["walls"]
                if finish
                in {section_finish(w, 0), section_finish(w, w["height"] - 1e-6)}
            ],
            "wall_material": finish.removeprefix("material:")
            if finish.startswith("material:")
            else None,
            "cut_height": CUT_HEIGHT,
        }
        for index, part in enumerate(_wall_solids(mesh)):
            if index == 0:
                cutaway = {
                    "cutaway_full": True,
                    "cutaway_geometry": {
                        "positions": preview.vertices.reshape(-1).tolist(),
                        "indices": preview.faces.reshape(-1).tolist(),
                    }
                    if preview is not None
                    else None,
                }
            else:
                cutaway = {"cutaway_upper": preview is not None}
            builder.add(
                "wall_network",
                part,
                "wall",
                material=material,
                metadata={**metadata, **cutaway},
            )

import json

import numpy as np
import pytest
import trimesh
from shapely.geometry import Polygon, box

from backend.app.architecture import (
    opening_footprint,
    validate_generated_structure,
    wall_sections,
)
from backend.app.consistency import verify_export
from backend.app.quality import footprint, validate_generated_furnishing
from backend.app.sample_objects import SAMPLE_OBJECTS
from backend.app.schemas import Furnishing, Layout
from scripts.build_showcase import ROOT, SHOWCASE_ID, document


def test_showcase_layout_and_door_clearances():
    doc = document()
    layout = Layout.model_validate({k: v for k, v in doc.items() if k in Layout.model_fields})
    validate_generated_structure(layout)
    validate_generated_furnishing(Furnishing(items=doc["furniture"], notes=[]), layout)


def test_bathroom_entrance_is_inside_and_clear_on_both_sides():
    doc = document()
    spine = next(wall for wall in doc["walls"] if wall["id"] == "spine")
    bathroom_door = max(
        (opening for opening in doc["openings"] if opening["wall_id"] == spine["id"]),
        key=lambda opening: opening["offset"],
    )
    west, start, east, end = opening_footprint(spine, bathroom_door).bounds
    terrace_wall = next(wall for wall in doc["walls"] if wall["id"] == "terrace")
    assert end + .08 <= terrace_wall["start"]["y"] - terrace_wall["thickness"] / 2
    assert bathroom_door["door_leaf"] and bathroom_door["width"] - .06 >= .70
    approach = box(west - .90, start, east + .60, end)
    door_top = bathroom_door["bottom"] + bathroom_door["height"]
    for bottom, top, _, section in wall_sections(doc):
        if bottom < door_top and top > bathroom_door["bottom"]:
            assert section.intersection(approach).area < 1e-6


def test_bathroom_fixtures_leave_space_to_use_and_keep_toilet_out_of_entry_view():
    doc = document()
    fixtures = {item.kind: footprint(item) for item in Furnishing(items=doc["furniture"], notes=[]).items
                if item.room_id == "bath"}
    bath = next(room for room in doc["rooms"] if room["id"] == "bath")
    room = Polygon([(point["x"], point["y"]) for point in bath["polygon"]])
    for kind, fixture in fixtures.items():
        left, _, right, front = fixture.bounds
        if kind == "toilet":
            _, front, _, _ = fixture.bounds
            use_space = box(left - .20, front - .70, right + .20, front)
            assert front >= 7.30  # The toilet sits beyond the bathroom door's sightline.
        else:
            use_space = box(left, front, right, front + .75)
        assert room.covers(use_space)
        assert all(use_space.intersection(other).area < 1e-6 for name, other in fixtures.items() if name != kind)


def test_shipped_showcase_structure_and_metadata():
    metadata = json.loads((ROOT / "frontend/src/showcase.json").read_text(encoding="utf-8"))
    public_metadata = json.loads((ROOT / f"public/models/{SHOWCASE_ID}.json").read_text(encoding="utf-8"))
    assert metadata == public_metadata
    assert metadata["id"] == SHOWCASE_ID
    catalog = json.loads((ROOT / "assets/furniture/catalog.json").read_text(encoding="utf-8"))
    assert metadata["furniture_version"] == catalog["version"]
    path = ROOT / "public" / metadata["model_url"].lstrip("/")
    assert path.stat().st_size < 12 * 1024 * 1024
    proof = verify_export(document(), path)
    assert proof["geometry_verified"]
    assert proof["floor_count"] == metadata["room_count"] == 7


def test_shipped_showcase_uses_real_assets_and_tv_elevation():
    scene = trimesh.load(ROOT / f"public/models/{SHOWCASE_ID}.glb", force="scene")
    doc = document()
    groups, fixtures = {}, []
    owners, attachments = set(), []
    vanity_top, countertop_objects = None, []
    for (_, node), edge in scene.graph.transforms.edge_data.items():
        metadata = edge.get("metadata", {})
        if "sample_object_id" in metadata:
            owners.add(metadata["sample_object_id"])
        if "attachment_index" in metadata:
            attachments.append(doc["furniture"][metadata["attachment_index"]]["kind"])
        if metadata.get("fixture_id"):
            fixtures.append(metadata)
        index = metadata.get("furniture_index")
        on_vanity = node.startswith(("vanity_towels", "vanity_bottle"))
        if index is None and not on_vanity:
            continue
        transform, geometry = scene.graph[node]
        mesh = scene.geometry[geometry].copy()
        mesh.apply_transform(transform)
        if on_vanity:
            countertop_objects.append(mesh.bounds)
        else:
            groups.setdefault(index, []).append(mesh.bounds)
            if doc["furniture"][index]["kind"] == "sink" and mesh.visual.material.name == "fine_stone":
                vanity_top = mesh.bounds
    assert vanity_top is not None and len(countertop_objects) == 2
    for bounds in countertop_objects:
        assert bounds[0, 1] == pytest.approx(vanity_top[1, 1], abs=.002)
        assert np.all(bounds[0, [0, 2]] >= vanity_top[0, [0, 2]])
        assert np.all(bounds[1, [0, 2]] <= vanity_top[1, [0, 2]])
    assert set(groups) == set(range(len(doc["furniture"])))
    for index, item in enumerate(doc["furniture"]):
        bounds = np.array(groups[index])
        bottom, top = bounds[:, 0, 1].min(), bounds[:, 1, 1].max()
        assert bottom == pytest.approx(0.035 + item["elevation"], abs=1e-4)
        assert top - bottom == pytest.approx(item["height"], abs=1e-4)
    assert len(fixtures) == 13
    assert owners == SAMPLE_OBJECTS.keys()
    assert attachments == ["sofa"] * 3
    assert all(f["fixture_id"].isascii() for f in fixtures)
    assert sum(f.get("fixture_visual_placeholder") is False for f in fixtures) == 8


def test_media_wall_mount_contacts_stone_and_trim_clears_tv():
    scene = trimesh.load(ROOT / f"public/models/{SHOWCASE_ID}.glb", force="scene")
    tv = trimesh.Scene()
    panel = None
    slats = []
    for (_, node), edge in scene.graph.transforms.edge_data.items():
        if edge.get("metadata", {}).get("builtin_kind") == "wall_television":
            transform, key = scene.graph[node]
            tv.add_geometry(scene.geometry[key], transform=transform)
        elif node.startswith(("tv_backdrop", "walnut_slats")):
            transform, key = scene.graph[node]
            bounds = scene.geometry[key].copy().apply_transform(transform).bounds
            if node.startswith("tv_backdrop"):
                panel = bounds
            else:
                slats.append(bounds)

    assert panel is not None and slats
    assert any(mesh.visual.material.baseColorTexture is not None for mesh in tv.geometry.values())
    low, high = tv.bounds
    assert high[0] == pytest.approx(panel[0, 0], abs=.001)
    assert tv.bounds[:, 2].mean() == pytest.approx(panel[:, 2].mean(), abs=.001)
    for start, end in slats:
        assert end[2] < low[2] or start[2] > high[2]


def test_showcase_garden_keeps_real_room_count_area_and_low_boundaries():
    data = document()
    layout = Layout.model_validate({k: v for k, v in data.items() if k in Layout.model_fields})
    validate_generated_furnishing(Furnishing(items=data["furniture"], notes=[]), layout)
    assert len(layout.rooms) == 7
    assert Polygon([(p.x, p.y) for p in layout.outline]).area == pytest.approx(93.2256)
    walls = {w.id: w for w in layout.walls}
    assert all(walls[key].height == 0.32 for key in ["terrace_front", "terrace_west", "terrace_east"])
    assert walls["terrace"].height == 2.8
    assert all(o.wall_id not in {"terrace_front", "terrace_west", "terrace_east"} for o in layout.openings)
    assert all(o.bottom + o.height <= walls[o.wall_id].height for o in layout.openings)


def test_showcase_finishes_are_reproducible_and_foliage_uses_shared_parts():
    import numpy as np

    from scripts.showcase_finishes import olive_tree, travertine_texture

    assert travertine_texture().tobytes() == travertine_texture().tobytes()
    tree = olive_tree()
    assert len(tree.geometry) == 6
    assert np.isfinite(tree.bounds).all()
    assert all(mesh.visual.material.metallicFactor == 0 for mesh in tree.geometry.values())


def test_shipped_showcase_retains_backdrop_and_attached_decorations_follow_walls():
    scene = trimesh.load(ROOT / f"public/models/{SHOWCASE_ID}.glb", force="scene")
    curtains, pictures, walls = [], [], []
    for (_, node), edge in scene.graph.transforms.edge_data.items():
        meta = edge.get('metadata', {})
        if meta.get('cutaway_full'):
            points = np.asarray(meta['cutaway_geometry']['positions']).reshape(-1, 3)
            upper = points[points[:, 1] > 1.20001]
            # 高墙只能出现在北/西背景墙范围，前侧及内部墙仍剖低。
            assert all(x <= -4.68 + 1e-5 or z <= -4.68 + 1e-5 for x, _, z in upper)
            walls.append(node)
        if '_curtain_panel_' in node or '_curtain_track_' in node:
            curtains.append(node)
            assert meta.get('cutaway_upper') is (meta['wall_id'] == 'east')
        if node.startswith('art_'):
            pictures.append(node)
            assert meta.get('cutaway_upper') is False
    assert walls and len(curtains) == 6 and len(pictures) >= 8
    assert sum('_curtain_cutaway_' in node for node in scene.graph.nodes_geometry) == 2
    assert {w['id'] for w in document()['walls'] if w.get('cutaway_keep')} == {'north', 'west'}


def test_backdrop_survives_layout_roundtrip_without_changing_full_structure():
    from backend.app.consistency import structure_hash
    from backend.app.glb_builder import Builder
    doc = document()
    layout = Layout.model_validate({k: v for k, v in doc.items() if k in Layout.model_fields})
    regular = layout.model_copy(deep=True)
    for wall in regular.walls:
        wall.cutaway_keep = False
    assert structure_hash(regular) == structure_hash(layout)
    previews, volumes = [], []
    for variant in [regular, layout]:
        builder = Builder({**variant.model_dump(), 'furniture': [], 'style': 'natural'}, ROOT / 'assets/furniture/catalog.json')
        builder.wall_network()
        heights = []
        for edge in builder.scene.graph.transforms.edge_data.values():
            meta = edge.get('metadata', {})
            if meta.get('cutaway_full'):
                heights.extend(np.asarray(meta['cutaway_geometry']['positions']).reshape(-1, 3)[:, 1])
        previews.append(max(heights))
        volumes.append(sum(mesh.volume for mesh in builder.scene.geometry.values()))
    assert previews == pytest.approx([1.2, 2.8])
    assert volumes[0] == pytest.approx(volumes[1])

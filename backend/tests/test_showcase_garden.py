"""验收实际交付模型的露台支撑、通道和卧室采光关系。"""

import numpy as np
import pytest
import trimesh
from shapely.geometry import box

from backend.app.glb_builder import asset_tags
from scripts.build_showcase import ROOT, SHOWCASE_ID, document


@pytest.fixture(scope="module")
def parts():
    scene = trimesh.load(ROOT / f"public/models/{SHOWCASE_ID}.glb", force="scene")
    result = []
    metadata = asset_tags(scene)
    for node in scene.graph.nodes_geometry:
        transform, geometry = scene.graph[node]
        mesh = scene.geometry[geometry].copy()
        mesh.apply_transform(transform)
        tags = metadata[node]
        if tags.get("wall_id") == "terrace" and tags.get("opening_part") == "leaf":
            node = "terrace_door_leaf"
        result.append((node, mesh.bounds))
    return result


def bounds(parts, prefix):
    values = np.array([b for name, b in parts if name.startswith(prefix)])
    assert len(values), prefix
    return np.array([values[:, 0].min(axis=0), values[:, 1].max(axis=0)])


def test_outdoor_seats_have_grounded_legs_supported_cushions_and_backrests(parts):
    for prefix, ground in [("terrace_sofa", .082), ("terrace_armchair", .082)]:
        legs = bounds(parts, prefix + "_leg")
        boards = bounds(parts, prefix + "_support_board")
        seat = bounds(parts, prefix + "_seat_cushion")
        back = bounds(parts, prefix + "_back_cushion")
        uprights = bounds(parts, prefix + "_back_post")
        assert legs[0, 1] == pytest.approx(ground, abs=1e-5)
        assert legs[1, 1] >= boards[0, 1]
        assert 0 <= seat[0, 1] - boards[1, 1] < .006
        assert back[0, 1] <= seat[1, 1]  # Back cushion rests on the seat.
        assert uprights[1, 1] > back[1, 1] - .06
    assert not any("terrace_bench" in name or "stone_bowl" in name for name, _ in parts)


def test_terrace_keeps_an_eighty_centimetre_access_route(parts):
    doc = document()
    outline = np.array([[p["x"], p["y"]] for p in doc["outline"]])
    center = (outline.min(axis=0) + outline.max(axis=0)) / 2
    route = box(3.66, 7.08, 4.46, 8.45)
    assert any(o["wall_id"] == "terrace" and o["kind"] == "door" and o["door_material"] == "glass"
               for o in doc["openings"])
    for prefix in ["terrace_sofa", "terrace_armchair", "terrace_coffee_table", "terrace_door_leaf"]:
        extent = bounds(parts, prefix)[:, [0, 2]] + center
        footprint = box(*extent.flatten())
        assert not footprint.intersects(route), prefix


def test_bedroom_headboard_is_on_solid_wall_with_side_daylight():
    openings = document()["openings"]
    assert any(o["wall_id"] == "east" and o["kind"] == "window" and o["offset"] < 1 for o in openings)
    assert not any(o["wall_id"] == "north" and o["offset"] + o["width"] > 6.35 for o in openings)

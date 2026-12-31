"""Exercise the production builder with a real asset and no Blender executable."""

import asyncio
import json
import struct
from dataclasses import replace

import pytest
import trimesh
from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.consistency import verify_export
from backend.app.glb_builder import Builder
from backend.app.main import create_app
from backend.app.modeling import build_model
from backend.app.schemas import Furnishing, Layout
from backend.tests.test_workflow import (
    FakeCodex,
    create_job,
    furniture_data,
    layout_data,
    wait_job,
)


def test_automatic_concave_outline_keeps_more_than_40_corners(tmp_path):
    from shapely.geometry import Polygon
    from shapely.ops import unary_union

    layout = layout_data()
    layout.update(walls=[], openings=[], lights=[])
    layout["rooms"] = [
        {"id": f"r{i}", "name": f"空间{i}", "kind": "other",
         "polygon": [{"x": x, "y": y} for x, y in
                     [(i, 0), (i + 1, 0), (i + 1, 2 + i % 2), (i, 2 + i % 2)]]}
        for i in range(24)
    ]
    footprint = unary_union([
        Polygon([(p["x"], p["y"]) for p in room["polygon"]])
        for room in layout["rooms"]
    ])
    layout["outline"] = [{"x": x, "y": y} for x, y in list(footprint.exterior.coords)[:-1]]
    assert len(layout["outline"]) > 40
    report = asyncio.run(build_model(Settings(), tmp_path, Layout.model_validate(layout),
                                     Furnishing(items=[], notes=[]), "natural"))
    scene = trimesh.load(tmp_path / "model.glb", force="scene")
    assert scene.extents[0] == pytest.approx(24)
    assert scene.extents[2] == pytest.approx(3)
    assert report["consistency"]["geometry_verified"]
    assert report["consistency"]["outline_verified"]


def test_new_layout_exports_glb_without_blender(tmp_path, monkeypatch):
    monkeypatch.setenv("BLENDER_PATH", str(tmp_path / "missing-blender.exe"))
    layout = layout_data()
    layout["lights"] = [
        {
            "id": "lamp",
            "name": "阅读灯",
            "kind": "floor_lamp",
            "x": 3,
            "y": 3,
            "elevation": 1.6,
            "lumens": 900,
            "temperature": 2700,
            "enabled": True,
        }
    ]
    report = asyncio.run(
        build_model(
            Settings(),
            tmp_path,
            Layout.model_validate(layout),
            Furnishing.model_validate(furniture_data()),
            "natural",
        )
    )
    assert report["engine"] == "trimesh"
    assert report["matched"] == 1
    assert not (tmp_path / "model.blend").exists()
    scene = trimesh.load(tmp_path / "model.glb", force="scene")
    assert scene.extents[0] >= 8
    assert scene.extents[1] >= 2.7
    with (tmp_path / "model.glb").open("rb") as file:
        file.read(12)
        length, _ = struct.unpack("<II", file.read(8))
        gltf = json.loads(file.read(length))
    assert any(
        node.get("extras", {}).get("fixture_id") == "lamp" for node in gltf["nodes"]
    )
    assert any(
        material.get("extras", {}).get("surface_category") == "floor"
        for material in gltf["materials"]
    )
    assert gltf.get("textures")
    # 所有灯具外壳与门窗部件带有独立对象标识，供三维点选使用。
    opening_nodes = [node for node in gltf["nodes"] if node.get("extras", {}).get("opening_index") == 0]
    assert opening_nodes
    assert all(node["extras"]["opening_kind"] == "door" for node in opening_nodes)
    lamp_nodes = [node for node in gltf["nodes"] if "mesh" in node and node.get("extras", {}).get("fixture_owner_id") == "lamp"]
    assert lamp_nodes


def test_kitchen_accessories_follow_furniture_selection(tmp_path):
    data = Layout.model_validate(layout_data()).model_dump()
    data.update(
        furniture=[{**furniture_data()["items"][0], "kind": "counter", "name": "Worktop", "use_id": "counter_sink"}],
        style="natural", furniture_mode="library", room_uses={"living": "kitchen"},
    )
    Builder(data, Settings().furniture_catalog).build(tmp_path)
    with (tmp_path / "model.glb").open("rb") as file:
        file.read(12)
        length, _ = struct.unpack("<II", file.read(8))
        gltf = json.loads(file.read(length))
    details = [node for node in gltf["nodes"] if any(word in node.get("name", "") for word in ["sink_", "faucet_"])]
    floor = next(node["extras"] for node in gltf["nodes"] if node.get("extras", {}).get("structure_kind") == "room")
    assert (floor["room_type"], floor["intended_use"]) == ("living", "kitchen")
    assert len(details) >= 4
    assert all(node["extras"]["use_id"] == "counter_sink" for node in details)
    assert all(node.get("extras", {}).get("furniture_index") == 0 for node in details)


def test_hidden_objects_are_excluded_from_glb_without_renumbering_selection(tmp_path):
    from backend.app.quality import finish_design

    data = layout_data()
    door = data["openings"][0]
    data["openings"] = [
        {**door, "edit_hidden": True},
        {**door, "offset": 3},
        {**door, "wall_id": "w1"},
    ]
    data["walls"][1]["edit_hidden"] = True
    data["lights"] = [
        {"id": "lamp", "name": "阅读灯", "kind": "floor_lamp", "x": 3, "y": 3, "edit_hidden": True}
    ]
    sofa = furniture_data()["items"][0]
    furniture = Furnishing(items=[{**sofa, "edit_hidden": True}, {**sofa, "x": 5}], notes=[])
    layout, furniture, quality = finish_design(Layout.model_validate(data), furniture, automatic=False)
    assert quality["opening_count"] == quality["furniture_count"] == 1
    assert quality["wall_count"] == len(data["walls"]) - 1
    assert quality["light_count"] == 0
    report = asyncio.run(build_model(Settings(), tmp_path, layout, furniture, "natural"))
    saved = json.loads((tmp_path / "layout.json").read_text())
    assert saved["furniture"][0]["edit_hidden"]
    assert len(saved["openings"]) == 3
    assert report["consistency"]["geometry_verified"]
    assert report["total"] == report["matched"] == 1
    assert report["lighting"]["light_count"] == 0
    scene = trimesh.load(tmp_path / "model.glb", force="scene")
    nodes = [edge.get("metadata", {}) for edge in scene.graph.transforms.edge_data.values()]
    assert {node["furniture_index"] for node in nodes if "furniture_index" in node} == {1}
    assert {node["opening_index"] for node in nodes if "opening_index" in node} == {1}
    assert all("w1" not in node.get("wall_ids", []) for node in nodes)


def test_export_retains_wall_mount_semantics_for_cutaway(tmp_path):
    data = Layout.model_validate(layout_data()).model_dump()
    item = {**furniture_data()["items"][0], "kind": "wall_television", "name": "挂墙电视",
            "width": 1.2, "depth": .1, "height": .7, "elevation": 1.1, "placement_surface": "wall"}
    data.update(furniture=[item], style="natural", furniture_mode="library")
    Builder(data, Settings().furniture_catalog).build(tmp_path)
    scene = trimesh.load(tmp_path / "model.glb", force="scene")
    parts = [e["metadata"] for e in scene.graph.transforms.edge_data.values()
             if e.get("metadata", {}).get("furniture_index") == 0]
    assert parts
    assert all(p["placement_surface"] == "wall" and p["furniture_kind"] == "wall_television" for p in parts)


def test_bare_fixture_parts_keep_light_records_with_placeholder_metadata(tmp_path):
    data = Layout.model_validate(layout_data()).model_dump()
    data.update(furniture=[], style="natural")
    data["lights"] = [
        {"id": kind, "name": kind, "kind": kind, "x": index + 2, "y": 3,
         "elevation": 2.4, "lumens": 900, "temperature": 3000, "enabled": True}
        for index, kind in enumerate(["bulb", "pendant", "floor_lamp"])
    ]
    Builder(data, Settings().furniture_catalog).build(tmp_path)
    with (tmp_path / "model.glb").open("rb") as file:
        file.read(12)
        length, _ = struct.unpack("<II", file.read(8))
        gltf = json.loads(file.read(length))
    sources = {node["extras"]["fixture_id"]: node["extras"] for node in gltf["nodes"]
               if node.get("extras", {}).get("fixture_id")}
    assert sources.keys() == {"bulb", "pendant", "floor_lamp"}
    assert all(source["fixture_lumens"] == 900 for source in sources.values())
    assert sources["bulb"]["fixture_visual_placeholder"] is True
    assert sources["pendant"]["fixture_visual_placeholder"] is True
    assert sources["floor_lamp"]["fixture_visual_placeholder"] is False
    parts = [node["extras"] for node in gltf["nodes"]
             if node.get("extras", {}).get("fixture_visual_id")]
    assert len(parts) >= 3
    assert {part["fixture_visual_id"] for part in parts} == {"bulb", "pendant"}
    assert all(part["fixture_visual_placeholder"] for part in parts)
    shades = [node["extras"] for node in gltf["nodes"]
              if node.get("extras", {}).get("fixture_soft_shadow")]
    assert len(shades) >= 1
    assert all(shade["fixture_owner_id"] == "floor_lamp" for shade in shades)


def test_all_wall_segments_survive_export_with_full_height_and_true_tile_material(
    tmp_path,
):
    data = Layout.model_validate(layout_data()).model_dump()
    data.update(furniture=[], style="natural")
    data["rooms"][0]["floor_finish"] = "tile"
    Builder(data, Settings().furniture_catalog).build(tmp_path)
    scene = trimesh.load(tmp_path / "model.glb", force="scene")
    walls = [mesh for name, mesh in scene.geometry.items() if name.startswith("wall_")]
    # The continuous wall ring has joined corners and a true door void.
    # Reusing node identifiers used to silently drop pieces around openings.
    expected = ((8.16 * 6.16 - 7.84 * 5.84) * 2.7 - 0.9 * 2.1 * 0.16)
    assert sum(mesh.volume for mesh in walls) == pytest.approx(expected, rel=1e-5)
    assert len(walls) == 1
    for mesh in walls:
        # GLB has separate UV vertices; weld only for this topology assertion.
        welded = mesh.copy()
        welded.merge_vertices(merge_tex=True, merge_norm=True)
        assert welded.is_watertight
    floor = next(
        mesh for name, mesh in scene.geometry.items() if name.startswith("room_floor_")
    )
    assert floor.visual.material.normalTexture is None
    assert floor.visual.material.baseColorTexture is not None


def test_library_without_sofa_exports_parametric_seating(tmp_path):
    catalog = tmp_path / "catalog.json"
    catalog.write_text(json.dumps({"version": "test", "items": []}), encoding="utf-8")
    data = Layout.model_validate(layout_data()).model_dump()
    data.update(furniture=furniture_data()["items"], furniture_mode="library", style="natural")
    Builder(data, catalog).build(tmp_path)
    scene = trimesh.load(tmp_path / "model.glb", force="scene")
    parts = scene.graph.nodes_geometry
    assert any(name.startswith("sofa_seat") for name in parts)
    assert any(name.startswith("sofa_back") for name in parts)
    assert sum(name.startswith("sofa_arm") for name in parts) == 2
    report = json.loads((tmp_path / "furniture-report.json").read_text(encoding="utf-8"))
    assert report["fallback"] == ["sofa"]


def test_repeated_furniture_parts_are_all_retained(tmp_path):
    data = Layout.model_validate(layout_data()).model_dump()
    data.update(
        furniture=[
            {
                "room_id": "living",
                "name": "茶几",
                "kind": "table",
                "x": 3,
                "y": 3,
                "width": 1,
                "depth": 0.6,
                "height": 0.45,
                "rotation": 0,
            }
        ],
        style="natural",
    )
    Builder(data, Settings().furniture_catalog).build(tmp_path)
    scene = trimesh.load(tmp_path / "model.glb", force="scene")
    legs = [name for name in scene.graph.nodes_geometry if name.startswith("coffee_table_leg")]
    assert len(legs) == 4


def test_api_generates_new_job_without_blender(tmp_path, monkeypatch):
    monkeypatch.setenv("BLENDER_PATH", str(tmp_path / "missing-blender.exe"))
    app = create_app(replace(Settings(), data_dir=tmp_path), client=FakeCodex())
    with TestClient(app) as client:
        health = client.get("/api/health").json()
        assert health["furniture_library"]["available"]
        assert health["model_builder"]["engine"] == "trimesh"
        job = wait_job(client, create_job(client, collaboration=False)["id"], timeout=60)
        assert job["status"] == "succeeded", job
        assert "blend_url" not in job["result"]
        assert client.get(job["result"]["model_url"]).content.startswith(b"glTF")


def test_painted_walls_export_explicit_nonmetallic_factor(tmp_path):
    document = layout_data()
    finishes = ["white", "cream", "sage", "gray"]
    for index, wall in enumerate(document["walls"]):
        wall["finish"] = finishes[index % len(finishes)]
    document.update(furniture=[], style="natural", furniture_mode="library")
    Builder(document, Settings().furniture_catalog).build(tmp_path)
    raw = (tmp_path / "model.glb").read_bytes()
    length = struct.unpack_from("<I", raw, 12)[0]
    gltf = json.loads(raw[20:20 + length])
    materials = [m for m in gltf["materials"] if m.get("name", "").startswith("wall_finish_")]
    assert materials
    for material in materials:
        assert material["pbrMetallicRoughness"]["metallicFactor"] == 0
        assert material["pbrMetallicRoughness"]["roughnessFactor"] == .75


def test_renamed_meshes_and_materials_preserve_semantics(tmp_path):
    class RenamedBuilder(Builder):
        def add(self, name, mesh, role, transform=None, metadata=None, material=None):
            (material or self.materials[role]).name = f"Custom 𠮷🪑 {role}"
            super().add("Part 𠮷", mesh, role, transform, metadata, material)

    data = layout_data()
    data["openings"][0].update(door_style="double", door_material="glass", width=1.8)
    data["rooms"][0].update(name="Café 𠮷 🪑", floor_material="floor-oak")
    doc = Layout.model_validate(data).model_dump()
    doc.update(furniture=furniture_data()["items"], style="natural", furniture_mode="basic")
    RenamedBuilder(doc, Settings().furniture_catalog).build(tmp_path)
    path = tmp_path / "model.glb"
    assert verify_export(doc, path)["geometry_verified"]
    raw = path.read_bytes()
    tree = json.loads(raw[20 : 20 + struct.unpack_from("<I", raw, 12)[0]])
    for section in ("nodes", "meshes", "materials"):
        assert all(entry.get("name", "").isascii() for entry in tree[section])
    assert len({node["name"] for node in tree["nodes"]}) == len(tree["nodes"])
    tags = [node.get("extras", {}) for node in tree["nodes"]]
    parts = [tag for tag in tags if tag.get("opening_index") == 0]
    assert {p["opening_part"] for p in parts} == {"fixed", "leaf", "leaf_frame", "handle"}
    assert len({p["opening_part_index"] for p in parts if p["opening_part"] == "leaf"}) == 2
    assert any(tag.get("room_name") == "Café 𠮷 🪑" for tag in tags)
    assert any(tag.get("surface_category") == "fabric" and tag.get("soft_role") == "upholstery" for tag in tags)
    materials = [m.get("extras", {}) for m in tree["materials"]]
    assert {"surface_category": "floor", "surface_id": "floor-oak"} in materials
    assert {"surface_category": "walls"} in materials

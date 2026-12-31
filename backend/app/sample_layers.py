"""Preserve shipped sample meshes as immutable local assets on copy.

Decorations are separate presentation layers: never counted as walls/rooms,
never used as recognition evidence, and explicitly editable in the UI.
"""
import hashlib
import io
import json
import struct
from collections import defaultdict
from pathlib import Path
from uuid import uuid4

import numpy as np
import trimesh
from shapely.geometry import Point, Polygon

from .glb_names import normalize_glb_names
from .library_models import sample_part_tags, save_snapshot, snapshot_file
from .project_labels import project_label
from .sample_objects import SAMPLE_OBJECTS


def atomic_write(path, content):
    temporary = path.with_name(uuid4().hex + ".tmp")
    try:
        temporary.write_bytes(content)
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def sample_cache(library, raw):
    return Path(library) / f"sample-{hashlib.sha256(raw).hexdigest()}-v8.json"


def preserve_sample(document, source, library, language="zh"):
    raw = Path(source).read_bytes()
    cache = sample_cache(library, raw)
    furniture_items = [
        {**item, "edit_id": item.get("edit_id") or f"furniture-{index}"}
        for index, item in enumerate(document["furniture"])
    ]

    def editable_document(data):
        floors = data["floor_materials"]
        items = [
            {**item, "asset_id": ref}
            for item, ref in zip(furniture_items, data["furniture_assets"], strict=True)
        ]
        # The mesh cache is shared by all languages. Resolve labels only on copy.
        room_names = {room["id"]: room["name"] for room in document["rooms"]}
        owners = {item["edit_id"]: item.get("name") for item in items}
        layers = []
        for cached in data["presentation_layers"]:
            layer = cached.copy()
            room_name = room_names[layer.pop("room_id")]
            parent = owners.get(layer.get("parent_furniture_id"))
            label = project_label(layer.pop("label_key"), language)
            layer["name"] = f"{parent or room_name} · {label}"[:80]
            layers.append(layer)
        for cached in data["extra_furniture"]:
            item = cached.copy()
            item["name"] = project_label(item.pop("label_key"), language)
            items.append(item)
        return {
            **document,
            "presentation_layers": layers,
            "rooms": [
                {**room, "floor_material": floors[room["id"]]} if room["id"] in floors else room
                for room in document["rooms"]
            ],
            "furniture": items,
        }

    if cache.exists():
        try:
            data = json.loads(cache.read_text(encoding="utf-8"))
            if len(data["furniture_assets"]) != len(document["furniture"]):
                raise ValueError("Incomplete sample furniture cache")
            for ref in data["furniture_assets"] + [p["asset_id"] for p in data["presentation_layers"]] + [p["asset_id"] for p in data["extra_furniture"]]:
                snapshot_file(library, ref)
            for ref in data.get("floor_materials", {}).values():
                texture = Path(library).parent / "materials" / (ref.split(":")[1] + ".png")
                if not texture.exists():
                    raise ValueError("Missing sample floor texture")
            return editable_document(data)
        except (ValueError, KeyError, TypeError, OSError):
            pass
    scene = trimesh.load(io.BytesIO(raw), file_type="glb", force="scene")
    metadata = {child: edge.get("metadata", {}) for (_, child), edge in scene.graph.transforms.edge_data.items()}
    cx = (min(p["x"] for p in document["outline"]) + max(p["x"] for p in document["outline"]))/2
    cy = (min(p["y"] for p in document["outline"]) + max(p["y"] for p in document["outline"]))/2
    rooms = [(room, Polygon([(p["x"], p["y"]) for p in room["polygon"]])) for room in document["rooms"]]
    groups, furniture = defaultdict(trimesh.Scene), defaultdict(trimesh.Scene)
    independent = defaultdict(trimesh.Scene)
    floor_materials = {}
    for node in scene.graph.nodes_geometry:
        transform, geometry = scene.graph[node]
        meta = metadata.get(node, {})
        mesh = scene.geometry[geometry]
        if meta.get("structure_kind") == "room":
            image = getattr(getattr(mesh.visual, "material", None), "baseColorTexture", None)
            if image is not None:
                content = io.BytesIO()
                image.save(content, format="PNG")
                pixels = content.getvalue()
                digest = hashlib.sha256(pixels).hexdigest()
                folder = Path(library).parent / "materials"
                folder.mkdir(parents=True, exist_ok=True)
                atomic_write(folder / f"{digest}.png", pixels)
                meta_path = folder / f"{digest}.json"
                if not meta_path.exists():
                    atomic_write(meta_path, json.dumps({"name_key": "sampleTexture"}, ensure_ascii=False).encode("utf-8"))
                floor_materials[meta["room_id"]] = f"texture:{digest}"
        if "furniture_index" in meta:
            index = meta["furniture_index"]
            item = document["furniture"][index]
            pose = trimesh.transformations.translation_matrix([item["x"]-cx, .035+item.get("elevation",0), item["y"]-cy]) @ trimesh.transformations.rotation_matrix(-np.radians(item["rotation"]), [0,1,0])
            furniture[index].add_geometry(mesh.copy(include_cache=True), node_name=node, transform=np.linalg.inv(pose) @ transform,
                                          metadata=sample_part_tags(meta))
            continue
        if any(key in meta for key in ("structure_kind", "architecture_network", "opening_index")):
            continue
        owner = SAMPLE_OBJECTS.get(meta.get("sample_object_id"))
        if owner:
            independent[owner].add_geometry(mesh.copy(include_cache=True), node_name=node, transform=transform,
                                            metadata=sample_part_tags(meta))
            continue
        world_center = trimesh.transform_points([mesh.bounds.mean(axis=0)], transform)[0]
        point = Point(world_center[0]+cx, world_center[2]+cy)
        room = min(rooms, key=lambda pair: pair[1].distance(point))[0]
        # Keep accessories in a linked layer so they follow their owner without
        # expanding the furniture bounds used for placement and scaling.
        owner_index = meta.get("attachment_index")
        key = (
            room["id"], bool(meta.get("cutaway_upper")),
            bool(meta.get("cutaway_only")), meta.get("wall_id"), owner_index,
        )
        # Authored lamps belong to the sample's presentation layers. Keep their
        # emitter metadata so saving/rebuilding a copy retains its night lighting.
        groups[key].add_geometry(mesh.copy(include_cache=True), node_name=node, transform=transform,
                                 metadata=sample_part_tags(meta))
    references = []
    for i in range(len(document["furniture"])):
        if not furniture[i].geometry:
            raise ValueError("Missing editable mesh in sample furniture")
        ref, _ = save_snapshot(library, furniture[i], preserve_sample=True)
        references.append(ref)
    layers, bindings = [], {}
    for number, ((room_id, upper, only, wall_id, owner_index), group) in enumerate(groups.items()):
        low, high = group.bounds
        ref, _ = save_snapshot(library, group, preserve_sample=True)
        layers.append({"id": f"sample-detail-{number}", "room_id": room_id,
                       "label_key": "upperDecor" if upper else "cutawayDecor" if only else "decor",
                       "asset_id": ref, "x": float((low[0]+high[0])/2+cx), "y": float((low[2]+high[2])/2+cy),
                       "elevation": float(low[1]), "rotation": 0, "visible": True,
                       "cutaway_upper": upper, "cutaway_only": only, "parent_wall_id": wall_id})
        if owner_index is not None:
            parent = furniture_items[owner_index]
            layers[-1]["parent_furniture_id"] = parent["edit_id"]
            layers[-1]["label_key"] = "decor"
        for node in group.graph.nodes_geometry:
            bindings[node] = {"presentation_layer_id": layers[-1]["id"]}
    extra_furniture = []
    for (identifier, kind, room_id), group in independent.items():
        low, high = group.bounds
        ref, dimensions = save_snapshot(library, group, preserve_sample=True)
        extra_furniture.append({"edit_id": f"sample-{identifier}", "label_key": identifier, "kind": kind,
            "room_id": room_id, "asset_id": ref, "x": float((low[0]+high[0])/2+cx),
            "y": float((low[2]+high[2])/2+cy), "elevation": max(0, float(low[1])-.035),
            "rotation": 0, "width": dimensions[0], "depth": dimensions[1], "height": max(.02, dimensions[2])})
        for node in group.graph.nodes_geometry:
            bindings[node] = {"furniture_index": len(document["furniture"]) + len(extra_furniture) - 1,
                              "furniture_kind": kind, "room_id": room_id}
    data = {"furniture_assets": references, "extra_furniture": extra_furniture, "presentation_layers": layers, "floor_materials": floor_materials, "model_bindings": bindings}
    cache.parent.mkdir(parents=True, exist_ok=True)
    atomic_write(cache, json.dumps(data, ensure_ascii=False).encode("utf-8"))
    return editable_document(data)


def write_editable_sample(source, library, destination, document):
    """只补原始 GLB 的对象索引，二进制网格、贴图和光照保持逐字节不变。"""
    raw = Path(source).read_bytes()
    cache = sample_cache(library, raw)
    bindings = json.loads(cache.read_text(encoding="utf-8"))["model_bindings"]
    size, chunk = struct.unpack_from("<II", raw, 12)
    if raw[:4] != b"glTF" or chunk != 0x4E4F534A:
        raise ValueError("Invalid sample GLB index")
    data = json.loads(raw[20:20+size])
    rooms = {room["id"]: room["name"] for room in document["rooms"]}
    for node in data.get("nodes", []):
        if node.get("name") in bindings:
            node["extras"] = {**node.get("extras", {}), **bindings[node["name"]]}
        meta = node.get("extras", {})
        if "furniture_index" in meta:
            meta["furniture_name"] = document["furniture"][meta["furniture_index"]]["name"]
        if "room_name" in meta and meta.get("room_id") in rooms:
            meta["room_name"] = rooms[meta["room_id"]]
    normalize_glb_names(data)
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    payload += b" " * (-len(payload) % 4)
    rest = raw[20+size:]
    atomic_write(Path(destination), struct.pack("<4sIIII", b"glTF", 2, 20+len(payload)+len(rest), len(payload), chunk) + payload + rest)


def add_presentation_layers(builder):
    for layer in builder.document.get("presentation_layers", []):
        if not layer.get("visible", True):
            continue
        source = trimesh.load(snapshot_file(builder.library_dir, layer["asset_id"]), force="scene")
        metadata = {child: edge.get("metadata", {}) for (_, child), edge in source.graph.transforms.edge_data.items()}
        pose = trimesh.transformations.translation_matrix([layer["x"]-builder.cx, layer["elevation"], layer["y"]-builder.cz]) @ trimesh.transformations.rotation_matrix(-np.radians(layer.get("rotation",0)), [0,1,0])
        for i, node in enumerate(source.graph.nodes_geometry):
            transform, geometry = source.graph[node]
            builder.scene.add_geometry(source.geometry[geometry].copy(include_cache=True), node_name=f"decor_layer_{layer['id']}_{i}", transform=pose @ transform,
                metadata={**sample_part_tags(metadata.get(node, {})),
                          "presentation_layer_id": layer["id"], "cutaway_upper": layer.get("cutaway_upper", False), "cutaway_only": layer.get("cutaway_only", False)})
        builder.asset_hashes[layer["asset_id"]] = layer["asset_id"].split(":")[1]

"""给 Blender 基础系列统一设置 PBR 参数，保留其切线、UV 和原始二进制数据。"""

import json
import struct
import sys
from pathlib import Path

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from backend.app.glb_names import normalize_glb_names

# 粗糙度、金属度。按同一室内环境标定，避免家电外壳及大面积实木产生镜面反光。
FINISHES = {
    "fabric": (.97, 0),
    "accent": (.96, 0),
    "wood": (.56, 0),
    "stone": (.45, 0),
    "white": (.21, 0),
    "metal": (.36, .79),
    "steel": (.38, .68),
    "screen": (.22, .06),
    "rubber": (.82, 0),
    "leaf": (.53, 0),
    "shower_glass": (.075, 0),
    "shower_frame": (.43, .6),
}


def tag_material_parts(document):
    # Blender exports one mesh per furniture item. Preserve each material role
    # on a separate node because trimesh drops glTF material extras on import.
    if len(document["meshes"]) != 1 or len(document["nodes"]) != 1:
        return
    parent = document["nodes"][0]
    primitives = document["meshes"][0]["primitives"]
    tags = []
    for part in primitives:
        extras = document["materials"][part["material"]].get("extras", {})
        tags.append({key: extras[key] for key in ("asset_role", "finish_id") if key in extras})
    if not any(tags):
        return
    if len(tags) == 1:
        parent.setdefault("extras", {}).update(tags[0])
        return
    del parent["mesh"]
    parent["children"] = list(range(1, len(primitives) + 1))
    document["meshes"] = []
    for i, (part, role) in enumerate(zip(primitives, tags)):
        name = f"part_{i}"
        document["meshes"].append({"name": name, "primitives": [part]})
        node = {"name": name, "mesh": i}
        if role:
            node["extras"] = role
        document["nodes"].append(node)


def finish(path):
    data = path.read_bytes()
    magic, version, length, size, chunk = struct.unpack_from("<4sIIII", data)
    if magic != b"glTF" or version != 2 or length != len(data) or chunk != 0x4E4F534A:
        raise ValueError(f"{path} GLB 文件无效")
    document = json.loads(data[20 : 20 + size])
    for mat in document["materials"]:
        tags = mat.get("extras", {})
        key = tags.get("finish_id") or tags.get("asset_role")
        if key in FINISHES:
            rough, metal = FINISHES[key]
            mat["pbrMetallicRoughness"].update(roughnessFactor=rough, metallicFactor=metal)
    tag_material_parts(document)
    normalize_glb_names(document)
    header = json.dumps(document, ensure_ascii=False, separators=(",", ":")).encode()
    header += b" " * (-len(header) % 4)
    binary = data[20 + size :]
    payload = struct.pack("<4sIIII", magic, version, 20 + len(header) + len(binary), len(header), chunk)
    updated = payload + header + binary
    if updated != data:
        temp = path.with_suffix(".glb.tmp")
        temp.write_bytes(updated)
        temp.replace(path)


if __name__ == "__main__":
    library = Path(__file__).resolve().parents[1] / "assets/furniture"
    for item in json.loads((library / "catalog.json").read_text(encoding="utf-8"))["items"]:
        if not item.get("generator"):
            finish(library / "glb" / (item["kind"] + ".glb"))

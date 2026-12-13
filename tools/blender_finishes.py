"""给 Blender 基础系列统一设置 PBR 参数，保留其切线、UV 和原始二进制数据。"""

import json
import struct
from pathlib import Path

# 粗糙度、金属度。按同一室内环境标定，避免家电外壳及大面积实木产生镜面反光。
FINISHES = {
    "软装_织物": (.97, 0),
    "软装_配色织物": (.96, 0),
    "木材_实木": (.56, 0),
    "石材_细纹": (.45, 0),
    "陶瓷_暖白": (.21, 0),
    "金属_拉丝黄铜": (.36, .79),
    "专用_steel": (.38, .68),
    "专用_screen": (.22, .06),
    "专用_rubber": (.82, 0),
    "植物_叶片": (.53, 0),
    "卫浴_无色透明玻璃": (.075, 0),
    "卫浴_哑黑铝框": (.43, .6),
}


def finish(path):
    data = path.read_bytes()
    magic, version, length, size, chunk = struct.unpack_from("<4sIIII", data)
    if magic != b"glTF" or version != 2 or length != len(data) or chunk != 0x4E4F534A:
        raise ValueError(f"{path} GLB 文件无效")
    document = json.loads(data[20 : 20 + size])
    for mat in document["materials"]:
        name = mat["name"]
        if name in FINISHES:
            rough, metal = FINISHES[name]
            mat["pbrMetallicRoughness"].update(roughnessFactor=rough, metallicFactor=metal)
        if name.startswith("软装_"):
            mat.setdefault("extras", {})["surface_category"] = "fabric"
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

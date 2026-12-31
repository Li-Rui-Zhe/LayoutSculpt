"""Shared by the application and standalone Blender exports."""


MATERIAL_NAMES = {
    "wall": "wall_latex",
    "wood": "solid_wood",
    "floor": "floor_planks",
    "fabric": "fabric",
    "accent": "accent_fabric",
    "stone": "fine_stone",
    "white": "warm_ceramic",
    "metal": "brushed_brass",
    "glass": "blue_glass",
    "leaf": "leaves",
    "base": "charcoal",
    "dark": "graphite",
    "soil": "soil",
}


def normalize_glb_names(tree):
    """Give external mesh parts portable names without touching display metadata."""
    for section, prefix in (("nodes", "node"), ("meshes", "mesh"), ("materials", "material")):
        entries = tree.get(section, [])
        reserved = {entry.get("name") for entry in entries}
        for index, entry in enumerate(entries):
            name = entry.get("name")
            if not name or name.isascii():
                continue
            identifier = f"{prefix}_{index}"
            while identifier in reserved:
                identifier += "_"
            entry["name"] = identifier
            reserved.add(identifier)

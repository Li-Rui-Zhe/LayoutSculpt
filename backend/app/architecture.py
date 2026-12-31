"""Wall footprints and height sections shared by modeling and structure checks."""

import math
from itertools import pairwise

from shapely.geometry import LineString, Polygon
from shapely.ops import unary_union

from .public_errors import diagnostic


def visible_document(document):
    """Keep hidden objects in the editable source, outside the rendered scene."""
    visible = document.copy()
    for key in ("rooms", "walls", "openings", "furniture", "lights"):
        visible[key] = [item for item in document.get(key, []) if not item.get("edit_hidden")]
    walls = {wall["id"] for wall in visible["walls"]}
    visible["openings"] = [o for o in visible["openings"] if o["wall_id"] in walls]
    return visible


def wall_line(wall):
    return LineString([(wall["start"]["x"], wall["start"]["y"]),
                       (wall["end"]["x"], wall["end"]["y"])])


def wall_footprint(wall):
    # Square ends meet at L/T junctions. Union removes the overlapping corner
    # faces, unlike exporting a separate rectangular box for each wall.
    return wall_line(wall).buffer(wall["thickness"] / 2, cap_style=3, join_style=2)


def opening_footprint(wall, opening):
    line = wall_line(wall)
    return LineString([line.interpolate(opening["offset"]),
                       line.interpolate(opening["offset"] + opening["width"])]).buffer(
        wall["thickness"] / 2 + 0.001, cap_style=2
    )


def wall_finish_key(wall):
    return f"material:{wall['wall_material']}" if wall.get("wall_material") else wall.get("finish", "default")


GLASS_BOUNDARIES = {"glass_railing", "glazing"}
BOUNDARY_GLASS = "boundary_glass"


def section_finish(wall, elevation):
    if wall.get("boundary_type") in GLASS_BOUNDARIES and elevation >= wall.get("sill_height", 0):
        return BOUNDARY_GLASS
    return wall_finish_key(wall)


def balcony_walls(room, walls):
    """Match actual boundary overlap, not every wall near a balcony corner."""
    shape = Polygon([(p["x"], p["y"]) for p in room["polygon"]])
    return [w for w in walls if wall_line(w).intersection(
        shape.boundary.buffer(w["thickness"] / 2 + 0.12)
    ).length > max(0.2, wall_line(w).length * 0.5)]


def wall_sections(document, cut_height=1.2):
    """Continuous, nonoverlapping wall solids at every opening elevation.

    Openings are cut through the whole network so a joint cannot fill a door
    back in. Finish groups own disjoint footprints, including at their corners.
    """
    walls = document["walls"]
    by_id = {w["id"]: w for w in walls}
    footprints = {w["id"]: wall_footprint(w) for w in walls}
    levels = sorted({0, cut_height, *(w["height"] for w in walls),
                     *(w.get("sill_height", 0) for w in walls if w.get("boundary_type") in GLASS_BOUNDARIES),
                     *(o["bottom"] for o in document["openings"]),
                     *(o["bottom"] + o["height"] for o in document["openings"])})
    sections = []
    for bottom, top in pairwise(levels):
        # 相同设计高度的浮点计算可能相差约 1e-16 米，不能挤出零厚度墙片。
        if top - bottom <= 1e-8:
            continue
        middle = (bottom + top) / 2
        voids = unary_union([
            opening_footprint(by_id[o["wall_id"]], o)
            for o in document["openings"]
            if o["bottom"] <= middle < o["bottom"] + o["height"]
        ])
        claimed = Polygon()
        finishes = sorted({section_finish(w, middle) for w in walls},
                          key=lambda finish: (finish == BOUNDARY_GLASS, finish == "default", finish))
        for finish in finishes:
            group = [w for w in walls if section_finish(w, middle) == finish
                     and w["height"] > middle]
            shape = unary_union([footprints[w["id"]] for w in group]).difference(voids)
            shape = shape.difference(claimed)
            claimed = claimed.union(shape)
            if not shape.is_empty and shape.area > 1e-8:
                sections.append((bottom, top, finish, shape))
    return sections


def structure_issues(layout, *, include_access=True):
    """Conservative feedback; proximity alone never deletes a real partition."""
    return visible_structure_issues(visible_document(layout.model_dump()), include_access=include_access)


def visible_structure_issues(data, *, include_access=True):
    walls = data["walls"]
    issues = []
    balcony_findings = []
    for room in data["rooms"]:
        if room["kind"] != "balcony":
            continue
        boundary = balcony_walls(room, walls)
        if room.get("balcony_type", "unknown") == "unknown":
            balcony_findings.append(diagnostic("balcony_type_unknown", room=room['name']))
        if room.get("balcony_type") == "open":
            for wall in boundary:
                if not wall["exterior"] or wall["height"] < 1.8 or wall.get("boundary_type") == "glazing":
                    continue
                # A room divider can be exterior-labelled by recognition. Preserve
                # it and avoid treating it as the balcony's outer guard.
                if any(other["id"] != room["id"] and wall in balcony_walls(other, [wall]) for other in data["rooms"]):
                    continue
                balcony_findings.append(diagnostic(
                    "balcony_height_check", room=room["name"], wall=wall["id"], height=f"{wall['height']:.2f}"
                ))
    for i, wall in enumerate(walls):
        line = wall_line(wall)
        a, b = line.coords
        dx, dy = (b[0] - a[0]) / line.length, (b[1] - a[1]) / line.length
        for other in walls[:i]:
            previous = wall_line(other)
            c, d = previous.coords
            ox, oy = (d[0] - c[0]) / previous.length, (d[1] - c[1]) / previous.length
            if abs(dx * oy - dy * ox) > math.sin(math.radians(2)):
                continue
            separation = line.distance(previous)
            half_widths = (wall["thickness"] + other["thickness"]) / 2
            positions = sorted((p[0] - a[0]) * dx + (p[1] - a[1]) * dy for p in [c, d])
            overlap = min(line.length, positions[1]) - max(0, positions[0])
            # A centimetre sliver between almost touching parallel walls is
            # typically a duplicated shared boundary, not a usable corridor.
            if 0.01 < separation < half_widths + 0.06 and overlap > 0.6:
                gap = max(0, separation - half_widths)
                issues.append(diagnostic(
                    "parallel_wall_overlap", wall=wall["id"], other=other["id"],
                    length=f"{overlap:.2f}", gap=f"{gap:.2f}",
                ))
    if include_access:
        openings = [opening_footprint(wall, opening).buffer(0.22)
                    for opening in data["openings"]
                    if opening["kind"] in {"door", "passage"} and opening.get("bottom", 0) <= .05
                    and opening["height"] >= 1.8 and opening["width"] >= .55
                    for wall in walls if wall["id"] == opening["wall_id"]]
        connected = rooms_with_open_access(data)
        for room in data["rooms"]:
            if room["kind"] not in {"bedroom", "bathroom", "shower_room", "sauna", "kitchen", "balcony"}:
                continue
            shape = Polygon([(point["x"], point["y"]) for point in room["polygon"]])
            if room["id"] not in connected and not any(shape.intersection(door).area > 0.01 for door in openings):
                issues.append(diagnostic("room_no_entrance", room=room['name']))
    return issues + balcony_findings


def rooms_with_open_access(data):
    """An open zone can reach a real door through a neighbouring zone.

    Erode by 25 cm before testing components: corner contact and wall cracks
    are not usable passages. No room names or AI confidence affect this check.
    """
    by_id = {wall["id"]: wall for wall in data["walls"]}
    doors = [opening_footprint(by_id[o["wall_id"]], o)
             for o in data["openings"]
             if o["kind"] in {"door", "passage"} and o.get("bottom", 0) <= .05
             and o["height"] >= 1.8 and o["width"] >= .55]
    if not doors:
        return set()
    footprint = Polygon([(p["x"], p["y"]) for p in data["outline"]])
    obstacles = unary_union([wall_footprint(w) for w in data["walls"]]).difference(unary_union(doors))
    walkable = footprint.difference(obstacles).buffer(-.25)
    components = [walkable] if walkable.geom_type == "Polygon" else getattr(walkable, "geoms", [])
    reachable = [part for part in components if part.area > .05
                 and any(part.distance(door.representative_point()) <= .26 for door in doors)]
    return {room["id"] for room in data["rooms"]
            if any(part.intersection(Polygon([(p["x"], p["y"]) for p in room["polygon"]])).area > .05
                   for part in reachable)}


def validate_generated_structure(layout):
    # Layout already validates buildable geometry. Proximity and missing access
    # are ambiguous image findings, retained by structure_issues for review and
    # delivery warnings; they must not reject a user's confirmed wall network.
    return layout

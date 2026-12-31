"""自动生成的有限任务照明，不改变已有灯具或人工编辑。"""
import math

from shapely.geometry import LineString, Point, Polygon

from .furnishing_quality import room_use
from .placement_geometry import walls_at_height
from .public_errors import diagnostic
from .schemas import MAX_LIGHT_NAME_LENGTH, LightFixture
from .spatial.rules import RULES


def generated_light_id(layout, prefix):
    used = {light.id for light in layout.lights}
    number = len(layout.lights) + 1
    while f"{prefix}_{number}" in used:
        number += 1
    return f"{prefix}_{number}"


def generated_light_name(room_name, suffix):
    return room_name[: MAX_LIGHT_NAME_LENGTH - len(suffix)] + suffix


def add_task_lighting(layout, plan, room_intents=None):
    changes = []
    for room in layout.rooms:
        use = room_use(room, room_intents or {})
        if use not in {"study", "kitchen"} or len(layout.lights) >= RULES["maxLights"]:
            continue
        polygon = Polygon([(p.x, p.y) for p in room.polygon])
        targets = [item for item in plan.items if item.room_id == room.id and not item.edit_hidden
                   and item.kind == ("desk" if use == "study" else "counter")]
        if not targets:
            continue
        item = max(targets, key=lambda item: item.width * item.depth)
        # 工作面已有灯具（包括用户关闭的灯具）时不叠加；不堆叠多组补光。
        if any(math.hypot(light.x-item.x, light.y-item.y) < .8 for light in layout.lights):
            continue
        heights = [wall.height for wall in layout.walls if wall.height >= 2
                   and polygon.boundary.distance(LineString([(wall.start.x, wall.start.y), (wall.end.x, wall.end.y)])) < .2]
        elevation = min(heights, default=2.7) - .12
        point = Point(item.x, item.y)
        if item.elevation + item.height + .3 >= elevation or not polygon.buffer(-.1).covers(point):
            continue
        if walls_at_height(layout, elevation, elevation + .1).distance(point) < .1:
            continue
        layout.lights.append(
            LightFixture(
                id=generated_light_id(layout, "task"),
                name=generated_light_name(room.name, diagnostic("light_task_suffix")),
                kind="downlight",
                x=item.x, y=item.y, elevation=elevation, temperature=4000, lumens=420,
            )
        )
        changes.append(diagnostic("task_light_added", room=room.name))
    return changes

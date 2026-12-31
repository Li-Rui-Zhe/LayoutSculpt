from backend.app.quality import (
    finish_design,
    furnishing_issues,
    prepare_generated_furnishing,
)
from backend.app.schemas import DesignIntent, Furnishing, Furniture, Layout
from backend.app.usability import access_issues, access_signature, door_sweeps, improve_access
from backend.tests.test_workflow import furniture_data, layout_data


def test_door_sweep_is_advisory_locatable_and_does_not_move_anything():
    data = layout_data()
    data["openings"][0].update(swing="right", angle=0)
    layout = Layout.model_validate(data)
    item = furniture_data()["items"][0]
    item.update(x=1.6, y=.5, width=.3, depth=.3)
    plan = Furnishing(items=[item], notes=[])
    before = plan.model_dump()
    issues = access_issues(plan, layout)
    assert any(i["code"] == "door_swing" and i["type"] == "openings" and i["index"] == 0 for i in issues)
    assert all(i["severity"] == "warning" for i in issues)
    assert plan.model_dump() == before
    layout.openings[0].door_style = "sliding"
    assert not any(i["code"] == "door_swing" for i in access_issues(plan, layout))


def test_hidden_and_high_furniture_do_not_block_door():
    data = layout_data()
    data["openings"][0].update(swing="right")
    layout = Layout.model_validate(data)
    item = furniture_data()["items"][0]
    item.update(x=1.6, y=.5, width=.3, depth=.3, edit_hidden=True)
    plan = Furnishing(items=[item], notes=[])
    assert not access_issues(plan, layout)
    plan.items[0].edit_hidden = False
    plan.items[0].elevation = 2.5
    assert not access_issues(plan, layout)


def test_access_checks_use_blocker_identity_instead_of_the_display_name():
    layout = Layout.model_validate(layout_data())
    layout.openings[0].swing = "right"
    sweeps = list(door_sweeps(layout))
    plan = Furnishing(items=[
        piece("plant", 1.6, .5, .3, .3, name="盆栽"),
        piece("plant", 4, 3, .3, .3, name="Plant"),
    ], notes=[])
    baseline = access_signature(plan, layout, sweeps, {})
    plan.items[0].name = "Plant"
    assert access_signature(plan, layout, sweeps, {}) == baseline
    plan.items.reverse()
    assert access_signature(plan, layout, sweeps, {}) != baseline


def test_cabinet_access_and_bed_access():
    layout = Layout.model_validate(layout_data())
    item = furniture_data()["items"][0]
    cabinet = {**item, "kind":"cabinet", "name":"衣柜", "x":3, "y":5.6, "width":1, "depth":.6}
    bed = {**item, "kind":"bed", "x":3, "y":3, "width":1.5, "depth":2, "height":.8}
    plan = Furnishing(items=[cabinet, bed], notes=[])
    assert any(i["code"] == "front_access" for i in access_issues(plan, layout))
    assert not any(i["code"] == "bed_access" for i in access_issues(plan, layout))


def piece(kind, x, y, width, depth, **fields):
    return Furniture(room_id="living", kind=kind, x=x, y=y, width=width, depth=depth,
                     height=.75, rotation=0, **fields)


def test_floor_plants_yield_to_bedside_turns_and_chair_pullout():
    layout = Layout.model_validate(layout_data())
    bed = piece("bed", 3, 3, 1.8, 2.2)
    chair = piece("chair", 6, 3, .46, .5)
    chair.rotation = 90
    corner = piece("plant", 7.5, 5.5, .4, .4)
    plan = Furnishing(items=[
        piece("plant", 4.25, 4, .55, .55),
        piece("plant", 6.5, 3, .4, .4),
        corner, bed, chair,
    ], notes=[])
    fitted = prepare_generated_furnishing(plan, layout)
    assert fitted.items == [item.model_copy(update={"auto_name": True}) for item in (corner, bed, chair)]
    assert finish_design(layout, plan, automatic=False)[1].items == plan.items

    bed.rotation = 90
    plants = Furnishing(items=[piece("plant", 2, 4.25, .55, .55), corner], notes=[])
    assert prepare_generated_furnishing(plants, layout, fixed_items=[bed]).items == [corner.model_copy(update={"auto_name": True})]


def test_desk_moves_with_seat_and_device_but_respects_manual_and_locked_items():
    layout = Layout.model_validate(layout_data())
    plan = Furnishing(items=[
        piece("desk", 4, 1.25, 1.2, .7),
        piece("chair", 4, .65, .45, .45),
        piece("model", 4, 1.25, .35, .25, elevation=.75, placement_surface="countertop",
              white_template="laptop"),
    ], notes=[])
    before = plan.model_dump()
    assert [issue["code"] for issue in access_issues(plan, layout)] == ["chair_access"]
    assert finish_design(layout, plan, automatic=False)[1].model_dump() == before
    _, moved, report = finish_design(layout, plan)
    assert not report["access_issues"] and not furnishing_issues(moved, layout)
    assert plan.model_dump() == before
    offsets = {round(b.y - a.y, 4) for a, b in zip(plan.items, moved.items)}
    assert len(offsets) == 1 and 0 < offsets.pop() <= .4
    assert moved.items[-1].elevation == .75
    assert not improve_access(moved, layout)
    for index in range(3):
        locked = plan.model_copy(deep=True)
        locked.items[index].edit_locked = True
        assert not improve_access(locked, layout)


def test_bedside_tables_clear_the_head_but_not_the_middle_of_a_bed():
    layout = Layout.model_validate(layout_data())
    plan = Furnishing(items=[piece("bed", 4, 3, 1.8, 2),
                             piece("nightstand", 2.8, 2.23, .48, .45),
                             piece("nightstand", 5.2, 2.23, .48, .45)], notes=[])
    assert not access_issues(plan, layout)
    assert not improve_access(plan, layout)
    for stand in plan.items[1:]:
        stand.y = 3
    assert [issue["code"] for issue in access_issues(plan, layout)] == ["bed_access"]


def test_bed_and_nightstand_can_clear_fixed_wardrobe_together():
    layout = Layout.model_validate(layout_data())
    wardrobe = piece("cabinet", 6, 2.8, 2, .6, edit_locked=True)
    wardrobe.rotation = 90
    rug = piece("rug", 4, 4, 2.2, 1.2)
    rug.height = .02
    plan = Furnishing(items=[piece("bed", 4, 3, 1.8, 2),
                             piece("nightstand", 5.2, 2.23, .48, .45), wardrobe, rug], notes=[])
    assert [issue["code"] for issue in access_issues(plan, layout)] == ["front_access"]
    assert improve_access(plan, layout)
    assert not access_issues(plan, layout)
    assert plan.items[0].x < 4 and round(plan.items[1].x - plan.items[0].x, 4) == 1.2
    assert plan.items[2] == wardrobe
    assert plan.items[3].x == plan.items[0].x


def test_sofa_and_coffee_table_move_together_to_reconnect_door_and_passage():
    data = layout_data()
    data["openings"].append({"wall_id": "w2", "kind": "passage", "offset": 1, "width": 1, "height": 2.1, "bottom": 0})
    layout = Layout.model_validate(data)
    sofa = piece("sofa", 4, 3, 5.2, .8)
    sofa.rotation = 90
    plan = Furnishing(items=[sofa, piece("coffee_table", 3, 3, .45, 1)], notes=[])
    assert not furnishing_issues(plan, layout)
    assert [issue["code"] for issue in access_issues(plan, layout)] == ["door_route"]
    assert improve_access(plan, layout)
    assert not access_issues(plan, layout)
    assert plan.items[0].y != 3 and plan.items[0].y == plan.items[1].y
    assert plan.items[0].x - plan.items[1].x == 1


def test_local_bed_clearance_alone_does_not_imply_a_route_from_door():
    layout = Layout.model_validate(layout_data())
    divider = piece("bookshelf", 4, 3, .5, 5.2)
    plan = Furnishing(items=[divider, piece("bed", 6, 3, 1.5, 2)], notes=[])
    assert [issue["code"] for issue in access_issues(plan, layout)] == ["furniture_route"]
    divider.edit_hidden = True
    assert not access_issues(plan, layout)
    divider.edit_hidden = False
    divider.elevation = 2
    assert not access_issues(plan, layout)


def test_desk_and_table_do_not_get_chair_overlap_allowance():
    layout = Layout.model_validate(layout_data())
    plan = Furnishing(items=[piece("desk", 4, 3, 1, .8), piece("table", 4.8, 3, 1, .8)], notes=[])
    assert furnishing_issues(plan, layout)
    adjusted = prepare_generated_furnishing(plan, layout)
    assert len(adjusted.items) == 2 and not furnishing_issues(adjusted, layout)
    plan.items[0].kind = "chair"
    assert not furnishing_issues(plan, layout)


def test_narrow_dining_room_turns_the_set_without_shrinking_or_removing_chairs():
    data = layout_data()
    for point in data["outline"]:
        point["x"] *= 2.5 / 8
    data["rooms"][0]["kind"] = "dining"
    layout = Layout.model_validate(data)
    table = piece("table", 1.25, 3, 1.1, 1.1, white_template="roundTable")
    chairs = []
    for x, y, angle in [(1.25, 2.14, 0), (1.25, 3.86, 180), (.39, 3, -90), (2.11, 3, 90)]:
        chair = piece("chair", x, y, .50, .54)
        chair.rotation = angle
        chairs.append(chair)
    plan = Furnishing(items=[table, *chairs], notes=[])
    assert len(access_issues(plan, layout)) == 2
    _, moved, report = finish_design(layout, plan)
    assert not report["access_issues"] and not furnishing_issues(moved, layout)
    assert moved.items[0].rotation != 0
    assert [(i.kind, i.width, i.depth) for i in moved.items] == [(i.kind, i.width, i.depth) for i in plan.items]
    assert finish_design(layout, moved)[1] == moved
    style = DesignIntent(style_only=True, rooms=[])
    for notes in ["中式", "Chinese style"]:
        assert finish_design(layout, plan, requirements=notes, intent=style)[1] == moved
    assert finish_design(layout, plan, requirements="餐桌保持原角度")[1] == plan
    plan.items[2].edit_locked = True
    assert finish_design(layout, plan)[1] == plan


def test_bed_can_change_wall_to_clear_wardrobe_without_moving_locked_items():
    data = layout_data()
    data["rooms"][0]["kind"] = "bedroom"
    data["openings"][0].update(kind="passage", offset=.15, width=.75)
    for point in data["outline"]:
        point["x"] *= 2.9 / 8
        point["y"] *= 2.3 / 6
    layout = Layout.model_validate(data)
    bed = piece("bed", 1.78, 1.1, 1.35, 1.95)
    bed.rotation = 90
    cabinet = piece("cabinet", .4, 1.75, .76, .45, edit_locked=True)
    cabinet.rotation = -90
    plan = Furnishing(items=[bed, cabinet], notes=[])
    assert [issue["code"] for issue in access_issues(plan, layout)] == ["bed_access", "front_access"]
    _, moved, report = finish_design(layout, plan)
    assert not report["access_issues"] and not furnishing_issues(moved, layout)
    assert moved.items[1] == cabinet
    assert moved.items[0].rotation != bed.rotation
    assert (moved.items[0].width, moved.items[0].depth) == (1.35, 1.95)
    assert finish_design(layout, plan, automatic=False)[1] == plan


def test_fridge_can_turn_sideways_without_moving_locked_neighbors():
    layout = Layout.model_validate(layout_data())
    plan = Furnishing(items=[
        piece("refrigerator", 4, 3, .6, .6),
        piece("bench", 4, 3.7, 2, .5, edit_locked=True),
        piece("bench", 4, 2.3, 2, .5, edit_locked=True),
    ], notes=[])
    before = plan.model_copy(deep=True)
    assert any(i["code"] == "front_access" for i in access_issues(plan, layout))
    assert not improve_access(plan, layout, allow_relayout=False)
    assert plan == before
    assert improve_access(plan, layout)
    assert abs(plan.items[0].rotation) == 90
    assert plan.items[1:] == before.items[1:]
    assert not access_issues(plan, layout)

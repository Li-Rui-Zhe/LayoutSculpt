"""生成质量回归：不压扁、不悬空、不覆盖有效成果，灯光不漏配。"""

import pytest

from backend.app.asset_selection import select_candidates
from backend.app.furnishing_quality import (
    CORE_NEEDS,
    functional_gaps,
    mounted_on_wall,
    normalize_catalog_sizes,
)
from backend.app.public_errors import diagnostic_language
from backend.app.quality import (
    finish_design,
    furnishing_issues,
    prepare_generated_furnishing,
)
from backend.app.schemas import (
    DesignIntent,
    Furnishing,
    Furniture,
    Layout,
    LightFixture,
    Opening,
    RoomIntent,
)
from backend.app.usability import (
    access_issues,
    complete_missing_furniture,
    improve_access,
)
from backend.tests.test_asset_selection import asset
from backend.tests.test_workflow import furniture_data, layout_data

ASSET = "file:" + "a" * 24


def room_requirements(use, *excluded):
    return {"living": RoomIntent(room_id="living", intended_use=use, excluded_furniture=list(excluded))}


@pytest.mark.parametrize("use", CORE_NEEDS)
def test_core_needs_have_display_labels_and_valid_furniture_kinds(use):
    layout = Layout.model_validate(layout_data())
    gaps = functional_gaps(layout, Furnishing(items=[], notes=[]), room_requirements(use))
    assert [gap["need_code"] for gap in gaps] == [need.code for need in CORE_NEEDS[use]]
    for gap in gaps:
        assert gap["need"] and gap["kinds"]
        room_requirements(use, *gap["kinds"])


def test_room_requirements_use_ids_and_only_allow_eligible_alternatives():
    layout = Layout.model_validate(layout_data())
    layout.rooms[0].name = "Office (west)"
    plan = Furnishing(items=[], notes=[])
    intent = room_requirements("study", "table", "bench")
    assert [gap["kinds"] for gap in functional_gaps(layout, plan, intent)] == [
        ["desk"], ["armchair", "chair"],
    ]
    assert not functional_gaps(layout, plan, room_requirements("study", "desk"))
    assert [gap["need"] for gap in functional_gaps(layout, plan, room_requirements("study", "chair"))] == ["书桌"]
    assert layout.rooms[0].kind == "living"


def test_automatic_furniture_uses_task_language_without_changing_placement():
    layout = Layout.model_validate(layout_data())
    layout.rooms[0].kind = "dining"
    layout.rooms[0].name = "Dining room"
    table = Furniture(kind="table", room_id="living", x=4, y=3, width=1.4,
                      depth=.8, height=.75, rotation=33, edit_locked=True)
    placements = []
    for language, need in (("zh", "餐椅"), ("en", "Dining chair")):
        token = diagnostic_language.set(language)
        try:
            plan = Furnishing(items=[table], notes=[])
            gaps = functional_gaps(layout, plan)
            assert gaps[0]["need"] == need
            complete_missing_furniture(plan, layout, gaps, {}, white=True)
            assert len(plan.items) == 3
            if language == "en":
                assert "Dining chair" in plan.notes[0]
                assert all(item.name.isascii() for item in plan.items)
            placements.append([item.model_dump(exclude={"name"}) for item in plan.items])
        finally:
            diagnostic_language.reset(token)
    assert placements[0] == placements[1]


def test_room_intent_rejects_ambiguous_or_invalid_targets():
    layout = Layout.model_validate(layout_data())
    room = room_requirements("study")["living"]
    for rooms in [[room, room], [room.model_copy(update={"room_id": "other"})]]:
        with pytest.raises(ValueError, match="room_id"):
            DesignIntent(style_only=False, rooms=rooms).by_room(layout)
    with pytest.raises(ValueError, match="style_only"):
        DesignIntent(style_only=True, rooms=[room]).by_room(layout)
    with pytest.raises(ValueError, match="excluded_furniture"):
        room_requirements("study", "椅子")


def test_dining_pair_matches_rotated_table_and_preserves_user_choices():
    data = layout_data()
    data["rooms"][0].update(kind="dining", name="餐厅")
    layout = Layout.model_validate(data)
    table = Furniture(kind="table", room_id="living", x=4, y=3, width=1.4,
                      depth=.8, height=.75, rotation=33, edit_locked=True)
    plan = Furnishing(items=[table], notes=[])
    before = table.model_dump()
    assert not functional_gaps(layout, plan, room_requirements("dining", "chair"))
    assert not functional_gaps(layout, Furnishing(items=[], notes=[]), room_requirements("dining", "table"))
    gaps = functional_gaps(layout, plan)
    assert [g["need"] for g in gaps] == ["餐椅"]
    complete_missing_furniture(plan, layout, gaps, {}, white=True)
    assert table.model_dump() == before
    assert [i.white_template for i in plan.items] == [None, "chair", "chair"]
    assert {i.rotation for i in plan.items[1:]} == {-147, 33}
    assert not functional_gaps(layout, plan)
    assert not furnishing_issues(plan, layout) and not access_issues(plan, layout)
    complete_missing_furniture(plan, layout, gaps, {}, white=True)
    assert len(plan.items) == 3
    plan.items = [table, plan.items[1].model_copy(update={"kind": "bench", "white_template": None})]
    assert not functional_gaps(layout, plan)


def test_study_uses_catalog_chair_and_checks_pullout_before_adding():
    data = layout_data()
    data["rooms"][0].update(kind="study", name="书房")
    layout = Layout.model_validate(data)
    desk = Furniture(kind="desk", room_id="living", x=4, y=.45, width=1.4,
                     depth=.65, height=.75, rotation=0)
    plan = Furnishing(items=[desk], notes=[])
    assert not functional_gaps(layout, plan, room_requirements("study", "chair", "bench", "armchair"))
    assets = {ASSET: {"name": "办公转椅", "dimensions": [.62, .65, 1.12], "asset_id": ASSET,
                      "kind": "chair", "catalog_kind": "office_chair"}}
    gaps = functional_gaps(layout, plan)
    complete_missing_furniture(plan, layout, gaps, assets, white=False)
    chair = plan.items[1]
    assert len(plan.items) == 2 and chair.asset_id == ASSET and chair.rotation == 180
    assert (chair.width, chair.depth, chair.height) == (.62, .65, 1.12)
    assert not furnishing_issues(plan, layout) and not access_issues(plan, layout)
    blocker = desk.model_copy(update={"kind": "cabinet", "y": 1.9, "edit_locked": True})
    plan.items = [desk, blocker]
    complete_missing_furniture(plan, layout, gaps, assets, white=False)
    assert plan.items == [desk, blocker] and functional_gaps(layout, plan) == gaps


def test_legacy_short_bed_warning_survives_seating_repair_in_adjacent_room():
    data = layout_data()
    data["rooms"] = [
        {"id": key, "name": name, "kind": kind, "polygon": [
            {"x": x, "y": y} for x, y in [(left, 0), (left + 4, 0), (left + 4, 6), (left, 6)]
        ]}
        for key, name, kind, left in [("b", "次卧", "bedroom", 0), ("d", "餐厅", "dining", 4)]
    ]
    layout = Layout.model_validate(data)
    bed = Furniture(kind="bed", room_id="b", x=2, y=3, width=.9, depth=1.65, height=.8, rotation=0)
    table = Furniture(kind="table", room_id="d", x=6, y=3, width=1.4, depth=.8, height=.75, rotation=0)
    plan = Furnishing(items=[bed, table], notes=[])
    original = furnishing_issues(plan, layout)
    assert len(original) == 1 and "尺寸" in original[0]
    complete_missing_furniture(plan, layout, functional_gaps(layout, plan), {}, white=True)
    assert len(plan.items) == 4 and not functional_gaps(layout, plan)
    assert furnishing_issues(plan, layout) == original
    assert original[0] in finish_design(layout, plan)[2]["issues"]


def test_corner_correction_preserves_catalog_size_and_respects_move_limit():
    data = layout_data()
    data["openings"] = []
    layout = Layout.model_validate(data)
    # 两面墙各占用 8 cm，所需位移分别是 20 cm 与 15 cm，恰好达到 25 cm 上限。
    cabinet = Furniture(kind="cabinet", room_id="living", x=.48, y=.23, width=1.2,
                        depth=.6, height=2, rotation=0, asset_id=ASSET)
    plan = Furnishing(items=[cabinet], notes=[])
    assets = {ASSET: {"dimensions": [1.2, .6, 2]}}
    result = prepare_generated_furnishing(plan, layout, assets=assets)
    placed, = result.items
    assert (placed.x, placed.y, placed.width, placed.depth, placed.rotation) == (.68, .38, 1.2, .6, 0)
    assert not furnishing_issues(result, layout)
    assert (cabinet.x, cabinet.y) == (.48, .23)
    cabinet.y = .21
    assert not prepare_generated_furnishing(plan, layout, assets=assets).items


def test_generated_door_sweep_clears_same_name_blockers_and_preserves_manual_layout():
    layout = Layout.model_validate(layout_data())
    layout.openings[0].swing = "right"
    items = [Furniture(kind="plant", name="绿植", room_id="living", x=x, y=.68, width=.22,
                       depth=.22, height=.65, rotation=0) for x in (1.18, 1.47)]
    plan = Furnishing(items=items, notes=[])
    before = plan.model_dump()
    _, manual, report = finish_design(layout, plan, automatic=False)
    assert manual.model_dump() == before
    assert [issue["code"] for issue in report["access_issues"]] == ["door_swing"]
    _, moved, report = finish_design(layout, plan)
    assert len(moved.items) == 2
    assert all((a.x, a.y) != (b.x, b.y) for a, b in zip(items, moved.items))
    assert not report["access_issues"] and not furnishing_issues(moved, layout)
    assert plan.model_dump() == before
    assert not improve_access(moved, layout)
    plan.items[0].edit_locked = True
    assert improve_access(plan, layout)
    assert (plan.items[0].x, plan.items[0].y) == (1.18, .68)
    assert access_issues(plan, layout)[0]["code"] == "door_swing"


def test_compact_bedroom_uses_single_bed_and_respects_passage_and_existing_cabinet():
    data = layout_data()
    for point in data["outline"]:
        point["x"] *= 1.95 / 8
        point["y"] *= 3.7 / 6
    data["rooms"][0].update(kind="bedroom", name="次卧")
    data["openings"][0].update(kind="passage", offset=.85)
    layout = Layout.model_validate(data)
    cabinet = Furniture(kind="cabinet", name="衣柜", room_id="living", x=.4, y=.45,
                        width=.55, depth=.5, height=2, rotation=0, edit_locked=True)
    plan = Furnishing(items=[cabinet], notes=[])
    original = cabinet.model_dump()
    complete_missing_furniture(plan, layout, functional_gaps(layout, plan), {}, white=True)
    assert plan.items[0].model_dump() == original
    assert plan.items[1].white_template == "bedSingle"
    assert not furnishing_issues(plan, layout) and not access_issues(plan, layout)
    assert not functional_gaps(layout, plan)


def test_no_fake_tiny_bed_and_no_forced_placement_in_occupied_space():
    data = layout_data()
    data["rooms"][0].update(kind="bedroom", name="次卧")
    layout = Layout.model_validate(data)
    items = [Furniture(kind="cabinet", room_id="living", x=x, y=3, width=3.8,
                       depth=4.7, height=2, rotation=0) for x in (2, 6)]
    plan = Furnishing(items=items, notes=[])
    complete_missing_furniture(plan, layout, functional_gaps(layout, plan), {}, white=True)
    assert plan.items == items
    assert functional_gaps(layout, plan)[0]["need"] == "床"


def test_compact_bathroom_only_reflows_automatic_templates_with_clear_access():
    data = layout_data()
    for point in data["outline"]:
        point["x"] *= 1.98 / 8
        point["y"] *= 1.54 / 6
    data["rooms"][0].update(kind="bathroom", name="卫生间")
    data["openings"][0].update(wall_id="w1", kind="passage", offset=.2, width=.6)
    layout = Layout.model_validate(data)
    shower = Furniture(kind="shower_open", white_template="openShower", room_id="living",
                       x=.58, y=.76, width=.85, depth=.8, height=2.05, rotation=-90)
    basin = Furniture(kind="sink", white_template="wallBasin", room_id="living",
                      placement_surface="wall", elevation=.65, x=1.27, y=1.28,
                      width=.48, depth=.32, height=.24, rotation=180)
    plan = Furnishing(items=[shower, basin], notes=[])
    gaps = functional_gaps(layout, plan)
    assert gaps[0]["kinds"] == ["toilet"]
    original = plan.model_dump()
    complete_missing_furniture(plan, layout, gaps, {}, white=True, allow_relayout=False)
    assert plan.model_dump() == original
    for change in ({"edit_locked": True}, {"edit_group": "group"}, {"white_template": None}):
        fixed = plan.model_copy(deep=True)
        fixed.items[0] = shower.model_copy(update=change)
        before = fixed.model_dump()
        complete_missing_furniture(fixed, layout, gaps, {}, white=True)
        assert fixed.model_dump() == before

    complete_missing_furniture(plan, layout, gaps, {}, white=True)
    assert [i.white_template for i in plan.items] == ["openShower", "wallBasin", "toilet"]
    assert plan.items[0].width >= .8 and plan.items[1].elevation == .65
    assert not furnishing_issues(plan, layout) and not access_issues(plan, layout)
    assert not functional_gaps(layout, plan)
    saved = plan.model_dump()
    complete_missing_furniture(plan, layout, gaps, {}, white=True)
    assert plan.model_dump() == saved


def test_sink_requires_toilet_and_clearance_and_reversed_cabinet_can_turn_in_place():
    data = layout_data()
    data["rooms"][0].update(kind="bathroom", name="卫生间")
    layout = Layout.model_validate(data)
    plan = Furnishing(items=[], notes=[])
    complete_missing_furniture(plan, layout, functional_gaps(layout, plan), {}, white=True)
    assert not plan.items
    plan.items.append(Furniture(kind="toilet", room_id="living", x=4, y=.55, width=.4,
                                depth=.7, height=.8, rotation=0))
    complete_missing_furniture(plan, layout, functional_gaps(layout, plan), {}, white=True)
    assert plan.items[1].white_template == "basin"
    assert not furnishing_issues(plan, layout)
    plan.items = [Furniture(kind="cabinet", room_id="living", x=4, y=5.6, width=1,
                            depth=.6, height=2, rotation=0)]
    assert improve_access(plan, layout)
    cabinet = plan.items[0]
    assert (cabinet.x, cabinet.y, abs(cabinet.rotation)) == (4, 5.6, 180)
    assert not access_issues(plan, layout)


def test_planner_keeps_detailed_and_compact_options():
    items = [asset(i, 1 + i * 0.1) for i in range(7)]
    items[-1]["quality_tier"] = "detailed"
    chosen = select_candidates(items)
    assert items[-1]["asset_id"] in {i["asset_id"] for i in chosen}
    assert items[0]["asset_id"] in {i["asset_id"] for i in chosen}


def test_catalog_furniture_is_not_flattened_and_original_is_untouched():
    plan = Furnishing.model_validate(furniture_data())
    plan.items[0].asset_id = ASSET
    plan.items[0].height = 0.12
    fixed = normalize_catalog_sizes(plan, {ASSET: {"dimensions": [2, 0.9, 0.8]}})
    assert fixed.items[0].height == 0.8
    assert plan.items[0].height == 0.12
    assert fixed.notes


def test_wall_item_cannot_be_fitted_to_window_or_floating_in_room():
    layout = Layout.model_validate(layout_data())
    item = Furniture(
        name="空调",
        kind="model",
        asset_id=ASSET,
        room_id="living",
        x=4,
        y=0.21,
        width=0.86,
        depth=0.22,
        height=0.3,
        elevation=2.1,
        rotation=0,
    )
    assert mounted_on_wall(item, layout)
    item.y = 3
    assert not mounted_on_wall(item, layout)
    item.y = 0.21
    # 窄窗口不经过机身中心，但仍不能作为完整安装墙面。
    layout.openings.append(
        Opening(
            wall_id="w0", kind="window", offset=3.7, width=0.3, bottom=1.8, height=0.6
        )
    )
    assert not mounted_on_wall(item, layout)


def test_countertop_device_requires_real_support_and_adjusts_height():
    layout = Layout.model_validate(layout_data())
    device = Furniture(
        name="微波炉",
        kind="model",
        asset_id=ASSET,
        room_id="living",
        x=4,
        y=3,
        width=0.49,
        depth=0.38,
        height=0.29,
        elevation=0,
        rotation=0,
    )
    assets = {
        ASSET: {"dimensions": [0.49, 0.38, 0.29], "placement_surface": "countertop"}
    }
    assert not prepare_generated_furnishing(
        Furnishing(items=[device], notes=[]), layout, assets=assets
    ).items
    desk = Furniture(
        kind="desk",
        room_id="living",
        x=4,
        y=3,
        width=1.2,
        depth=0.6,
        height=0.75,
        rotation=0,
    )
    plan = prepare_generated_furnishing(
        Furnishing(items=[device, desk], notes=[]), layout, assets=assets
    )
    assert len(plan.items) == 2
    assert plan.items[0].elevation == 0.75


def test_completion_keeps_existing_furniture_immutable_and_does_not_overlap():
    layout = Layout.model_validate(layout_data())
    existing = Furnishing.model_validate(furniture_data()).items[0]
    before = existing.model_dump()
    addition = existing.model_copy(update={"name": "addition"})
    result = prepare_generated_furnishing(
        Furnishing(items=[addition], notes=[]), layout, fixed_items=[existing]
    )
    assert not result.items
    assert existing.model_dump() == before


def test_table_lamp_does_not_replace_main_light_and_manual_off_is_preserved():
    layout = Layout.model_validate(layout_data())
    layout.lights = [
        LightFixture(id="task", name="台灯", kind="table_lamp", x=2, y=2, elevation=0.8)
    ]
    plan = Furnishing.model_validate(furniture_data())
    finished, _, _ = finish_design(layout, plan)
    assert [l.kind for l in finished.lights] == ["table_lamp", "ceiling"]
    assert finished.lights[-1].elevation == 2.58
    finished.lights[-1].enabled = False
    assert len(finish_design(finished, plan)[0].lights) == 2


def test_workflow_recovers_only_missing_core_item_and_retains_valid_table(tmp_path):
    import json

    from fastapi.testclient import TestClient

    from backend.tests.test_workflow import FakeCodex, app_for, create_job, wait_job

    class RepairClient(FakeCodex):
        async def generate(self, **kwargs):
            if kwargs["schema"]["title"] != "Furnishing":
                return await super().generate(**kwargs)
            self.calls.append(kwargs)
            if '"completion_only":true' in kwargs["prompt"]:
                return json.dumps(furniture_data())
            bad = furniture_data()
            bad["items"][0].update(name="客厅沙发", x=20, y=20)
            bad["notes"] = ["局部补充未完成，用户要求保留这段说明"]
            bad["items"].append(
                {
                    "name": "保留桌",
                    "kind": "table",
                    "room_id": "living",
                    "x": 6,
                    "y": 4,
                    "width": 1.2,
                    "depth": 0.8,
                    "height": 0.75,
                    "rotation": 0,
                }
            )
            return json.dumps(bad)

    fake = RepairClient()
    with TestClient(app_for(tmp_path, fake)) as client:
        job = wait_job(client, create_job(client, collaboration=False)["id"])
        assert job["status"] == "succeeded", job.get("error")
        document = json.loads(
            (tmp_path / "jobs" / job["id"] / "layout.json").read_text("utf-8")
        )
        assert {i["kind"] for i in document["furniture"]} == {"sofa", "table"}
        table = next(i for i in document["furniture"] if i["kind"] == "table")
        assert (table["x"], table["y"], table["width"], table["depth"]) == (
            6,
            4,
            1.2,
            0.8,
        )
        assert (
            sum('"completion_only":true' in call["prompt"] for call in fake.calls) == 1
        )
        repeated = wait_job(client, create_job(client, collaboration=False)["id"])
        assert repeated["status"] == "succeeded"
        stages = repeated["result"]["pipeline_metrics"]["stages"]
        assert any(s["role"] == "furnishing" and s["cache_hit"] for s in stages)
        for result in (job, repeated):
            report = tmp_path / "jobs" / result["id"] / "furnishing-quality.json"
            quality = json.loads(report.read_text("utf-8"))
            assert quality["remaining"] == []
            assert "暂未放置客厅沙发" not in "".join(quality["notes"])
            assert "局部补充未完成，用户要求保留这段说明" in quality["notes"]

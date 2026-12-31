"""规划候选覆盖所有可用款式，尊重个人素材授权及建模尺寸。"""

import asyncio

from fastapi.testclient import TestClient

from backend.app.ai_requests import asset_input, furniture_input
from backend.app.schemas import Furniture
from backend.app.asset_selection import asset_styles, select_candidates
from backend.app.library import LibraryService
from backend.tests.test_diy import design_data
from backend.tests.test_workflow import FakeCodex, app_for


def asset(key, size=2, style="natural", **extra):
    return dict(
        asset_id=f"file:{key:024x}",
        name=f"沙发款式{key}",
        kind="sofa",
        dimensions=[size, 0.8, 0.8],
        family="sofa",
        category="living",
        source="builtin",
        style=style,
        **extra,
    )


def test_candidates_include_every_variant_regardless_of_category_language_or_style():
    items = [asset(i, 1 + i * 0.1, "cream" if i < 5 else "natural") for i in range(10)]
    items[-1].update(
        category="Studio",
        rooms=["影音室"],
        name="Convertible lounger",
        catalog_kind="new_variant",
        tags=[],
    )
    chosen = select_candidates(items)
    assert [item["asset_id"] for item in chosen] == [item["asset_id"] for item in items]
    assert "styles" not in items[0]
    assert chosen[-1]["name"] == "Convertible lounger"


def test_builtin_translation_does_not_replace_personal_or_new_asset_names():
    items = [
        asset(1, catalog_kind="aircon_tower"),
        asset(2, catalog_kind="unknown", placement_surface="wall", default_elevation=1.7),
    ]
    items[0].update(source="imported", name="My custom model")
    personal, new = asset_input(select_candidates(items))
    assert personal["name"] == "My custom model" and "name_en" not in personal
    assert new["name"] == items[1]["name"] and "name_en" not in new
    assert new["placement_surface"] == "wall" and new["default_elevation"] == 1.7


def test_completion_uses_the_selected_catalog_variant_before_snapshotting():
    tower = asset(1, catalog_kind="aircon_tower")
    item = Furniture(
        asset_id=tower["asset_id"], name="空调", auto_name=True, kind="model", room_id="a",
        x=1, y=1, width=.5, depth=.5, height=1.8, rotation=0,
    )
    assets = {item.asset_id: tower}
    assert furniture_input(item, assets=assets)["name"] == "Cylindrical tower air conditioner"
    item.auto_name = False
    assert furniture_input(item, assets=assets)["name"] == "空调"


def test_shared_equipment_and_ai_input_keep_compatible_styles_without_management_fields():
    item = asset(1)
    item.update(family="computer", source_asset_id="private", description="不发给 AI")
    assert set(asset_styles(item)) == {"natural", "cream", "modern"}
    wire = asset_input([{**item, "styles": asset_styles(item)}])[0]
    assert (
        wire["styles"] == ["natural", "cream", "modern"] and wire["style"] == "natural"
    )
    assert "description" not in wire and "source_asset_id" not in wire


def test_personal_assets_require_opt_in_and_archived_assets_stay_out_of_ai(tmp_path):
    with TestClient(app_for(tmp_path, FakeCodex())) as client:
        design = client.post("/api/diy/assets", json={"design": design_data()}).json()
        settings = client.app.state.settings
        service = LibraryService(settings, client.app.state.store, client.app.state.diy)
        all_items = asyncio.run(service.catalog())
        identifier = f"diy:{design['id']}"
        assert identifier in {i["asset_id"] for i in all_items}
        assert identifier not in {
            i["asset_id"] for i in asyncio.run(service.catalog(for_ai=True))
        }
        builtin = next(i["asset_id"] for i in all_items if i["source"] == "builtin")
        response = client.post(
            "/api/drafts/library:new",
            json={
                "revision": 0,
                "document": {"aiEnabled": [identifier], "archived": [builtin]},
            },
        )
        assert response.status_code == 200
        candidates = asyncio.run(service.catalog(for_ai=True))
        assert identifier in {i["asset_id"] for i in candidates}
        assert builtin not in {i["asset_id"] for i in candidates}
        selected = select_candidates(candidates)
        assert identifier in {i["asset_id"] for i in selected}
        assert {i["asset_id"] for i in selected} == {i["asset_id"] for i in candidates}
        assert builtin not in {i["asset_id"] for i in selected}
        # 过滤只作用于 AI，归档不破坏现有文件引用。
        assert (
            client.post("/api/library/placement", json={"id": builtin}).status_code
            == 200
        )


def test_catalog_styles_use_codes_and_ignore_display_names():
    assert asset_styles({"family": "computer"}) == ["natural", "cream", "modern"]
    assert asset_styles({"style": "walnut"}) == ["natural", "modern"]
    assert asset_styles({"style": "walnut", "name": "New name"}) == ["natural", "modern"]
    assert asset_styles({"style": "胡桃木质"}) == []


def test_candidates_are_stable_deduplicated_and_fit_the_model_contract():
    valid = [asset(1, 0.1), asset(2, 6)]
    invalid = [
        asset(3, float("nan")),
        asset(4, 0),
        asset(5, True),
        asset(6, 6.01),
        asset(7, archived=True),
        {**asset(8), "dimensions": [1, 1, 3.01]},
        {**asset(9), "dimensions": [1, 1]},
    ]
    items = valid + invalid + [valid[0]]
    first = select_candidates(items)
    assert first == select_candidates(reversed(items))
    assert [item["asset_id"] for item in first] == [item["asset_id"] for item in valid]


def test_custom_style_keeps_different_style_representatives_and_compact_fallback():
    items = [
        asset(1, 1, "未知风格"),
        asset(2, 2, "natural"),
        asset(3, 2, "cream"),
        asset(4, 2, "modern"),
    ]
    chosen = select_candidates(items)
    assert len(chosen) == 4
    assert {s for item in chosen for s in item["styles"]} == {
        "natural",
        "cream",
        "modern",
    }

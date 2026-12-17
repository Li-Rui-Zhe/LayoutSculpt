"""家具候选筛选、布局规划与缺项补齐。"""

import asyncio
import json

from .ai_requests import asset_input, layout_input
from .asset_selection import select_candidates
from .codex import CodexError
from .furnishing_quality import functional_gaps
from .quality import prepare_generated_furnishing
from .resilience import transient_ai_error
from .schemas import (
    CustomStyleFurnishing,
    Furnishing,
    Layout,
    validate_furnishing,
)
from .usability import complete_missing_furniture


def create_furnishing_node(settings, store, run_agent, library):
    async def furnish(state):
        await store.update(
            state["job_id"],
            stage="规划家具布置",
            progress=58,
            agent="家具规划",
            message="正在安排家具，并检查房间边界",
        )
        layout = Layout.model_validate(state["layout"])
        asset_items = []
        candidates = []
        if state["options"].get("furniture_mode", "library") == "library":
            if library:
                asset_items = await library.catalog(for_ai=True)
            else:
                catalog = json.loads(settings.furniture_catalog.read_text(encoding="utf-8"))
                asset_items = [{**item, "catalog_kind": item["kind"]} for item in catalog["items"]]
            available_count = len(asset_items)
            asset_items = select_candidates(
                asset_items, layout, state["options"]["style"],
                state["options"].get("notes", "") + " " + state["options"].get("style_description", ""),
            )
            candidates = asset_input(asset_items)
            (settings.workspace(state["job_id"]) / "furnishing-candidates.json").write_text(
                json.dumps({"available": available_count, "selected": len(asset_items),
                            "style": state["options"]["style"], "items": candidates},
                           ensure_ascii=False, indent=2), encoding="utf-8",
            )
        allowed_assets = {
            item["asset_id"]: item for item in asset_items if "asset_id" in item
        }
        custom_style = state["options"].get("style") == "custom"
        style_context = {}
        if custom_style:
            from .surface_materials import FLOOR_MATERIALS, MATERIALS, WALL_MATERIALS
            from .texture_assets import available_textures

            textures = (await asyncio.to_thread(available_textures, settings))["items"]
            surface_catalog = {
                "walls": [MATERIALS[key] for key in WALL_MATERIALS],
                "floor": [MATERIALS[key] for key in FLOOR_MATERIALS],
            }
            for item in textures:
                for category in item.get("categories", ["walls", "floor"]):
                    if category in surface_catalog:
                        surface_catalog[category].append(
                            {
                                "id": item["id"],
                                "name": item["name"],
                                "family": item["family"],
                                "finish": item["finish"],
                            }
                        )

            style_context = {
                "style_description": state["options"]["style_description"],
                "surface_catalog": surface_catalog,
                "selected_wall_material": state["options"].get("wall_material"),
                "selected_floor_material": state["options"].get("floor_material"),
            }

        def validate_asset_references(plan):
            for item in plan.items:
                if item.white_template and (
                    state["options"].get("furniture_mode") != "basic"
                    or state["options"].get("creation_mode") == "model"
                ):
                    raise ValueError("自主设计请使用本次提供的家具类型或素材")
                if item.asset_id and (
                    item.asset_id not in allowed_assets
                    or item.kind != allowed_assets[item.asset_id]["kind"]
                ):
                    raise ValueError("家具素材 ID 或类型不在本次目录中，请使用目录提供的 asset_id 和 kind")

        def validate_plan(plan):
            validate_furnishing(plan, layout)
            if custom_style:
                for field, category in [
                    ("wall_material", "walls"),
                    ("floor_material", "floor"),
                ]:
                    if getattr(plan, field) not in {
                        entry["id"] for entry in surface_catalog[category]
                    }:
                        raise ValueError(
                            "饰面不在本次用途对应的材质目录中，请从提供的目录选择"
                        )
            validate_asset_references(plan)

        planned_rooms = set()
        planned_names = set()

        def prepare_plan(plan):
            # 先核对来源，再做几何修正，避免错误素材被删除后绕过检查。
            validate_asset_references(plan)
            planned_rooms.clear()
            planned_rooms.update((item.room_id, item.kind) for item in plan.items)
            planned_names.clear()
            planned_names.update((item.room_id, item.kind, item.name or item.kind) for item in plan.items)
            return prepare_generated_furnishing(plan, layout, assets=allowed_assets)

        continuing = bool(state.get("furnishing_resume") and state.get("furniture", {}).get("items"))
        if continuing:
            furniture = state["furniture"]
            style_scheme = state.get("style_scheme", {})
            traces = []
        else:
            try:
                furniture, trace = await run_agent(
                    state,
                    "furnishing",
                    "furniture-planning",
                    CustomStyleFurnishing if custom_style else Furnishing,
                    {
                        "layout": layout_input(layout),
                        "style": state["options"]["style"],
                        "furniture_assets": candidates,
                        **style_context,
                    },
                    validate_plan,
                    transform=prepare_plan,
                )
            except (TimeoutError, ValueError, CodexError, ConnectionError) as exc:
                if isinstance(
                    exc, (CodexError, ConnectionError)
                ) and not transient_ai_error(exc):
                    raise
                reason = (
                    "超时"
                    if isinstance(exc, TimeoutError)
                    else "连接暂时不可用"
                    if transient_ai_error(exc)
                    else "结果无法读取"
                )
                warning = f"家具规划{reason}，已保留通过几何校验的房屋结构，家具尚未完成，可手动布置或重新规划家具。"
                if custom_style:
                    warning += "自定义风格搭配尚未完成，已保留风格描述供重新规划使用。"
                await store.update(state["job_id"], agent="家具规划", message=warning)
                return {
                    "furniture": {"items": [], "notes": [warning]},
                    "furnishing_status": "incomplete",
                    "style_scheme": {},
                }
            style_scheme = (
                {
                    key: furniture.pop(key)
                    for key in ("render_style", "wall_material", "floor_material")
                }
                if custom_style
                else {}
            )
            traces = [trace]
        retained = Furnishing.model_validate(furniture)
        requirements = state["options"].get("notes", "")
        gaps = functional_gaps(layout, retained, requirements)
        # 仅补明确用途的必需项；用户明确不要的项目已由检查器排除。
        unresolved = gaps
        basic = state["options"].get("furniture_mode") == "basic"
        if continuing:
            targets = set(state.get("furnishing_targets", []))
            recover = [gap for gap in gaps if gap["room_id"] in targets]
        elif basic:
            recover = gaps
        else:
            available = {asset.get("kind") for asset in allowed_assets.values()}
            recover = [
                gap for gap in gaps
                if any(kind in available or (gap["room_id"], kind) in planned_rooms for kind in gap["kinds"])
            ]
        # 用户指定用途或规格时，由规划模型处理；默认规划先在本地尝试补放。
        white = basic and state["options"].get("creation_mode") != "model"
        if recover and not requirements.strip():
            await asyncio.to_thread(
                complete_missing_furniture, retained, layout, recover, allowed_assets,
                white=white, allow_relayout=not continuing,
            )
            unresolved = functional_gaps(layout, retained, requirements)
            recover = [gap for gap in recover if gap in unresolved]
        if len(retained.items) >= 90:
            recover = []
        if recover:
            await store.update(state["job_id"], stage="完善家具方案", progress=72,
                               message="正在为放不下的主要家具寻找合适尺寸，已完成布置保持不动")
            def prepare_additions(plan):
                # 补充请求不能改变饰面、结构或已完成的家具。
                validate_asset_references(plan)
                for item in plan.items:
                    if not any(item.room_id == gap["room_id"] and item.kind in gap["kinds"] for gap in recover):
                        raise ValueError("只补充指定房间缺少的核心家具，不重复添加其他物件")
                if len(plan.items) > 10:
                    raise ValueError("局部补充最多 10 件家具")
                return prepare_generated_furnishing(
                    plan, layout, assets=allowed_assets, fixed_items=retained.items, preserve_rooms=True,
                )
            try:
                additions, completion_trace = await run_agent(
                    state, "furnishing_completion", "furniture-planning", Furnishing,
                    {"layout": layout_input(layout), "furniture_assets": candidates,
                     "completion_only": True, "missing_functions": recover,
                     "fixed_furniture": [item.model_dump(exclude_defaults=True) for item in retained.items],
                     "previous_issues": retained.notes, "style": state["options"]["style"]},
                    transform=prepare_additions,
                )
                extra = Furnishing.model_validate(additions)
                if len(retained.items) + len(extra.items) <= 90:
                    retained.items.extend(extra.items)
                    retained.notes = list(dict.fromkeys([*extra.notes, *retained.notes]))[:20]
                    # 只在本次补回桌子后再试配椅，避免对同一空位重复搜索或再次请求 AI。
                    new_tables = {item.room_id for item in extra.items if item.kind in {"table", "desk"}}
                    unresolved = functional_gaps(layout, retained, requirements)
                    seats = [gap for gap in unresolved
                             if gap in recover and gap["room_id"] in new_tables and "chair" in gap["kinds"]]
                    if seats and not requirements.strip():
                        await asyncio.to_thread(complete_missing_furniture, retained, layout, seats,
                                                allowed_assets, white=white, allow_relayout=False)
                        unresolved = functional_gaps(layout, retained, requirements)
                traces.append(completion_trace)
            except (TimeoutError, ValueError, CodexError, ConnectionError):
                retained.notes = ["局部补充未完成，已保留可用家具布置，可继续人工设计。", *retained.notes][:20]
        resolved = [gap for gap in gaps if gap not in unresolved]
        if resolved:
            labels = {name for gap in resolved for room, kind, name in planned_names
                      if room == gap["room_id"] and kind in gap["kinds"]}
            retained.notes = [note for note in retained.notes if not any(
                note.startswith(f"暂未放置{label}：") for label in labels)]
            if not unresolved:
                retained.notes = [note for note in retained.notes if not (
                    note.endswith("尚未完成，已保留现有布置；可继续补齐，无需重新生成整屋。")
                    or note.startswith("局部补充未完成，")
                )]
            retained.notes = ["已完成主要家具的局部补充。", *retained.notes][:20]
        furniture = retained.model_dump()
        (settings.workspace(state["job_id"]) / "furnishing-quality.json").write_text(
            json.dumps({"completion_requested": recover, "remaining": unresolved,
                        "notes": retained.notes, "furniture_count": len(retained.items)}, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        if library:
            furniture = (await library.resolve_furnishing(furniture)).model_dump()
            validate_furnishing(Furnishing.model_validate(furniture), layout)
        if unresolved and furniture["items"]:
            room_names = {room.id: room.name for room in layout.rooms}
            missing = "、".join(f"{room_names[gap['room_id']]}的{gap['need']}" for gap in unresolved)
            furniture["notes"] = [f"{missing}尚未完成，已保留现有布置；可继续补齐，无需重新生成整屋。", *furniture["notes"]][:20]
        if not furniture["items"]:
            furniture["notes"] = [
                "本次方案未包含可放置的家具，已保留完整房屋结构，可手动补充或重新规划家具。",
                *furniture["notes"],
            ][:20]
        return {
            "furniture": furniture,
            "agents": traces,
            "style_scheme": style_scheme,
            "furnishing_status": "completed" if furniture["items"] and not unresolved else "incomplete",
            "furnishing_targets": list(dict.fromkeys(gap["room_id"] for gap in unresolved)),
        }

    return furnish

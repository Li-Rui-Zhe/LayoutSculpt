"""家具候选筛选、布局规划与缺项补齐。"""

import asyncio
import json

from ..ai_requests import asset_input, furnishing_schema, furniture_input, layout_input
from ..asset_selection import select_candidates
from ..codex import CodexError
from ..furnishing_quality import (
    allow_local_changes,
    functional_gaps,
    planning_requirements,
)
from ..public_errors import Diagnostic, diagnostic, message_entry, unique_messages
from ..quality import prepare_generated_furnishing
from ..resilience import transient_ai_error
from ..schemas import (
    CustomStyleFurnishing,
    DesignIntent,
    Furnishing,
    FurnishingPlan,
    Layout,
    validate_furnishing,
)
from ..spatial.rules import RULES
from ..usability import complete_missing_furniture
from ..white_furniture import (
    furniture_template,
    planning_uses,
    uses_white_templates,
    white_template_input,
)
from .warnings import resumed_notes


def create_furnishing_node(settings, store, run_agent, library):
    async def furnish(state):
        await store.update(
            state["job_id"],
            stage_code="plan_furniture",
            progress=58,
            agent_code="furnitureAgent",
            message_code="plan",
        )
        layout = Layout.model_validate(state["layout"])
        requirements = planning_requirements(state["options"])
        asset_items = []
        candidates = []
        basic = state["options"].get("furniture_mode") == "basic"
        white = uses_white_templates(
            library=not basic, creation_mode=state["options"].get("creation_mode")
        )
        if not basic:
            if library:
                asset_items = await library.catalog(for_ai=True)
            else:
                catalog = json.loads(settings.furniture_catalog.read_text(encoding="utf-8"))
                asset_items = [{**item, "source": "builtin", "catalog_kind": item["kind"]} for item in catalog["items"]]
            available_count = len(asset_items)
            asset_items = select_candidates(asset_items)
            candidates = asset_input(asset_items)
            (settings.workspace(state["job_id"]) / "furnishing-candidates.json").write_text(
                json.dumps({"available": available_count, "selected": len(asset_items),
                            "style": state["options"]["style"], "items": candidates},
                           ensure_ascii=False, indent=2), encoding="utf-8",
            )
        allowed_assets = {
            item["asset_id"]: item for item in asset_items if "asset_id" in item
        }
        style = {"style": state["options"]["style"]}
        custom_style = style["style"] == "custom"
        output_type = FurnishingPlan if requirements else Furnishing
        style_context = {}
        if custom_style:
            style["style_description"] = state["options"]["style_description"]
            output_type = CustomStyleFurnishing
            from ..report_labels import ENGLISH_MATERIALS
            from ..spatial.surface_catalog import (
                FLOOR_MATERIALS,
                MATERIALS,
                WALL_MATERIALS,
            )
            from ..texture_assets import available_textures

            textures = (await asyncio.to_thread(available_textures, settings, language="en"))["items"]
            surface_catalog = {
                "walls": [{**MATERIALS[key], **ENGLISH_MATERIALS[key]} for key in WALL_MATERIALS],
                "floor": [{**MATERIALS[key], **ENGLISH_MATERIALS[key]} for key in FLOOR_MATERIALS],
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
                "surface_catalog": surface_catalog,
                "selected_wall_material": state["options"].get("wall_material"),
                "selected_floor_material": state["options"].get("floor_material"),
            }

        async def request_plan(role, plan_type, payload, transform, validate=None):
            needed = {
                kind for gap in payload.get("missing_functions", []) for kind in gap["kinds"]
            }
            schema = furnishing_schema(
                plan_type,
                library=not basic,
                creation_mode=state["options"].get("creation_mode"),
                surface_catalog=payload.get("surface_catalog"),
                needed=needed,
            )
            payload["furniture_assets"] = [
                item for item in candidates if not needed or item["kind"] in needed
            ]
            fields = schema["$defs"]["Furniture"]["properties"]
            if "use_id" in fields:
                payload["furniture_uses"] = planning_uses(needed)
            if "white_template" in fields:
                payload["white_templates"] = white_template_input(needed)
            return await run_agent(
                state, role, "furniture-planning", plan_type, payload,
                post_validate=validate, transform=transform, response_schema=schema,
            )

        def validate_asset_references(plan):
            for item in plan.items:
                if white and item.use_id and not item.white_template:
                    item.white_template = furniture_template(item)
                if item.white_template and not white:
                    raise ValueError(diagnostic("designAssetRequired"))
                if item.asset_id and (
                    item.asset_id not in allowed_assets
                    or item.kind != allowed_assets[item.asset_id]["kind"]
                ):
                    raise ValueError(diagnostic("designAssetUnknown"))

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
                            diagnostic("finishUnknown")
                        )
            validate_asset_references(plan)

        omissions = []

        def prepare_plan(plan):
            # 先核对来源，再做几何修正，避免错误素材被删除后绕过检查。
            validate_asset_references(plan)
            room_intents = plan.design_intent.by_room(layout) if isinstance(plan, FurnishingPlan) else {}
            omissions.clear()
            return prepare_generated_furnishing(
                plan, layout, assets=allowed_assets, room_intents=room_intents, omissions=omissions,
            )

        resume = state.get("furnishing_resume")
        previous_notes = resumed_notes(state) if resume else []
        continuing = resume == "complete_missing"
        if continuing:
            furniture = {**state["furniture"], "notes": previous_notes}
            design_intent = state.get("design_intent")
            style_scheme = state.get("style_scheme", {})
            traces = []
        else:
            try:
                furniture, trace = await request_plan(
                    "furnishing", output_type,
                    {"layout": layout_input(layout), **style, **style_context},
                    transform=prepare_plan, validate=validate_plan,
                )
            except (TimeoutError, ValueError, CodexError, ConnectionError) as exc:
                if isinstance(
                    exc, (CodexError, ConnectionError)
                ) and not transient_ai_error(exc):
                    raise
                if isinstance(exc, TimeoutError):
                    code = "furnishingTimeout"
                elif transient_ai_error(exc):
                    code = "furnishingOffline"
                else:
                    code = "furnishingInvalid"
                await store.update(state["job_id"], agent_code="furnitureAgent", message_code=code)
                return {
                    "furniture": {"items": [], "notes": [str(note) for note in previous_notes]},
                    "furnishing_messages": [message_entry(note) for note in previous_notes],
                    "furnishing_failure": code,
                    "furnishing_required": True,
                    "style_scheme": {},
                }
            furniture["notes"] = unique_messages([*previous_notes, *furniture["notes"]])[:20]
            design_intent = furniture.pop("design_intent", None)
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
        intent = DesignIntent.model_validate(design_intent) if design_intent else None
        room_intents = intent.by_room(layout) if intent else {}
        local_completion = allow_local_changes(intent, requirements)

        def remaining_gaps():
            return functional_gaps(
                layout, retained, room_intents,
            )

        gaps = remaining_gaps()
        # 缺项由交付阶段根据最终结果展示，其他未放置的物件保留说明。
        pending = {(gap["room_id"], kind) for gap in gaps for kind in gap["kinds"]}
        skipped = [message for room, kind, message in omissions if (room, kind) not in pending]
        pending_notes = [message for room, kind, message in omissions if (room, kind) in pending]
        retained.notes = unique_messages([*skipped, *furniture["notes"]])[:20]
        # 仅补明确用途的必需项；用户明确不要的项目已由检查器排除。
        unresolved = gaps
        recover = gaps
        # 用户指定用途或规格时，由规划模型处理；默认规划先在本地尝试补放。
        if recover and local_completion:
            await asyncio.to_thread(
                complete_missing_furniture, retained, layout, recover, allowed_assets,
                white=white, allow_relayout=not continuing, room_intents=room_intents,
            )
            unresolved = remaining_gaps()
            recover = [gap for gap in recover if gap in unresolved]
        if len(retained.items) >= RULES["maxFurniture"]:
            recover = []
        if recover:
            await store.update(state["job_id"], stage_code="refine_furniture", progress=72,
                               message_code="adjust")
            def prepare_additions(plan):
                # 补充请求不能改变饰面、结构或已完成的家具。
                validate_asset_references(plan)
                for item in plan.items:
                    if not any(item.room_id == gap["room_id"] and item.kind in gap["kinds"] for gap in recover):
                        raise ValueError(diagnostic("completionScope"))
                if len(plan.items) > 10:
                    raise ValueError(diagnostic("completionLimit"))
                return prepare_generated_furnishing(
                    plan, layout, assets=allowed_assets, fixed_items=retained.items, preserve_rooms=True, omissions=[],
                )
            try:
                additions, completion_trace = await request_plan(
                    "furnishing_completion", Furnishing,
                    {"layout": layout_input(layout),
                     "completion_only": True,
                     "missing_functions": [
                         {key: gap[key] for key in ("room_id", "room_name", "need_code", "kinds")}
                         for gap in recover
                     ],
                     **({"design_intent": design_intent} if design_intent else {}),
                     "fixed_furniture": [
                         furniture_input(item, assets=allowed_assets, exclude_defaults=True)
                         for item in retained.items
                     ],
                     "previous_issues": [
                         note.fields() if isinstance(note, Diagnostic) else note
                         for note in [*pending_notes, *retained.notes][:20]
                     ], **style},
                    transform=prepare_additions,
                )
                extra = Furnishing.model_validate(additions)
                if len(retained.items) + len(extra.items) <= RULES["maxFurniture"]:
                    retained.items.extend(extra.items)
                    retained.notes = unique_messages([*additions["notes"], *retained.notes])[:20]
                    # 只在本次补回桌子后再试配椅，避免对同一空位重复搜索或再次请求 AI。
                    new_tables = {item.room_id for item in extra.items if item.kind in {"table", "desk"}}
                    unresolved = remaining_gaps()
                    seats = [gap for gap in unresolved
                             if gap in recover and gap["room_id"] in new_tables and "chair" in gap["kinds"]]
                    if seats and local_completion:
                        await asyncio.to_thread(complete_missing_furniture, retained, layout, seats,
                                                allowed_assets, white=white, allow_relayout=False, room_intents=room_intents)
                        unresolved = remaining_gaps()
                traces.append(completion_trace)
            except (TimeoutError, ValueError, CodexError, ConnectionError):
                await store.update(state["job_id"], message_code="completionPartial")
        if any(gap not in unresolved for gap in gaps):
            retained.notes = unique_messages([diagnostic("completionDone"), *retained.notes])[:20]
        furniture = retained.model_dump()
        (settings.workspace(state["job_id"]) / "furnishing-quality.json").write_text(
            json.dumps({"completion_requested": recover, "remaining": unresolved,
                        "notes": retained.notes, "furniture_count": len(retained.items)}, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        if library:
            furniture = (await library.resolve_furnishing(furniture)).model_dump()
            validate_furnishing(Furnishing.model_validate(furniture), layout)
        return {
            "furniture": furniture,
            "furnishing_messages": [message_entry(text) for text in retained.notes],
            "agents": traces,
            "style_scheme": style_scheme,
            "design_intent": design_intent,
            "furnishing_required": True,
            "furnishing_failure": None,
        }

    return furnish

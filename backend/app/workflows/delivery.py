"""构建预览与最终模型，校验产物并生成交付信息。"""

import asyncio
import json
import logging
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

from ..ai_cache import read_metrics, record_metric
from ..consistency import source_hash, structure_hash
from ..data_schema import read_project
from ..furnishing_quality import planning_requirements
from ..modeling import preview_directory
from ..public_errors import diagnostic, diagnostic_language
from ..schemas import (
    DesignIntent,
    Furnishing,
    Layout,
    signed_area,
)
from ..store import message_fields
from ..surface_design import apply_generation_surfaces
from .warnings import job_warnings


def furnishing_delivery(state, furniture, quality):
    """Decide delivery once, using the final layout. Manual-only designs can be empty."""
    gaps = quality["functional_gaps"]
    incomplete = state.get("furnishing_required", False) and (not furniture.items or bool(gaps))
    quality["furnishing_complete"] = not incomplete
    quality["pending_furniture"] = list(dict.fromkeys(gap["room_id"] for gap in gaps)) if incomplete else []
    code = notice = None
    if incomplete and furniture.items:
        code = "furnishingGaps"
        separator = "、" if diagnostic_language.get() == "zh" else ", "
        missing = separator.join(
            diagnostic("roomGap", room=gap["room_name"], need=gap["need"]) for gap in gaps
        )
        notice = diagnostic("deliveryGaps", missing=missing)
    elif incomplete:
        failure = state.get("furnishing_failure")
        if failure:
            quality["furnishing_failure"] = failure
        code = failure or "noFurnitureFit"
        notice = message_fields(code)["message"]
        if state["options"].get("style_description") and code != "noFurnitureFit":
            separator = "" if diagnostic_language.get() == "zh" else " "
            notice += separator + message_fields("styleSaved")["message"]
    return {
        "delivery_status": "structure_ready" if incomplete else "ready",
        "delivery_notice_code": code,
        "delivery_notice": notice,
    }


def create_delivery_nodes(settings, store, model_builder, finish_design, furnish):
    async def build(state):
        build_started = time.perf_counter()
        await store.update(
            state["job_id"],
            stage_code="build_model",
            progress=82,
            agent_code="modelAgent",
            message_code="build",
        )
        workspace = settings.workspace(state["job_id"])
        if state.get("source_sha256") and state[
            "source_sha256"
        ] != await asyncio.to_thread(source_hash, workspace / "source.png"):
            raise ValueError(diagnostic("sourceChanged"))
        layout = Layout.model_validate(state["layout"])
        if state.get("design_intent"):
            intent = DesignIntent.model_validate(state["design_intent"])
            layout.room_uses = {entry.room_id: entry.intended_use for entry in intent.rooms}
        else:
            intent = DesignIntent.for_saved_layout(layout)
        automatic = not (
            state.get("operation") == "edit"
            or state.get("preserve_design")
            or state.get("furnishing_resume") == "complete_missing"
        )
        layout, furniture, quality = await asyncio.to_thread(
            finish_design,
            layout,
            Furnishing.model_validate(state["furniture"]),
            automatic=automatic,
            requirements=planning_requirements(state["options"]),
            intent=intent,
        )
        if automatic:
            scheme = state.get("style_scheme", {})
            layout = apply_generation_surfaces(
                layout,
                {
                    "wall_material": state["options"].get("wall_material")
                    or scheme.get("wall_material"),
                    "floor_material": state["options"].get("floor_material")
                    or scheme.get("floor_material"),
                },
            )
        render_style = state["options"]["style"]
        if render_style == "custom":
            render_style = (
                state.get("style_scheme", {}).get("render_style")
                or state.get("render_style")
                or state["options"].get("render_style")
                or "natural"
            )
        confirmation = state.get("confirmation")
        if confirmation and (
            confirmation.get("structure_hash") != structure_hash(layout)
            or confirmation["source_sha256"]
            != await asyncio.to_thread(source_hash, workspace / "source.png")
        ):
            raise ValueError(diagnostic("confirmChangedSource"))
        delivery = furnishing_delivery(state, furniture, quality)
        if intent:
            quality["design_intent"] = intent.model_dump()
        (workspace / "quality-report.json").write_text(
            json.dumps(quality, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        furniture_report = await model_builder(
            settings,
            workspace,
            layout,
            furniture,
            render_style,
            furniture_mode=state["options"].get("furniture_mode", "library"),
        )
        quality.update(furniture_report.get("lighting", {}))
        (workspace / "quality-report.json").write_text(
            json.dumps(quality, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        final_source_hash = await asyncio.to_thread(
            source_hash, workspace / "source.png"
        )
        if state.get("source_sha256") and state["source_sha256"] != final_source_hash:
            raise ValueError(diagnostic("sourceChanged"))
        if confirmation and confirmation["source_sha256"] != final_source_hash:
            raise ValueError(diagnostic("sourceChanged"))
        record_metric(
            workspace,
            {
                "role": "build",
                "status": "validated",
                "cache_hit": False,
                "elapsed_seconds": round(time.perf_counter() - build_started, 3),
            },
        )
        base = f"/api/jobs/{state['job_id']}/artifacts"
        result = {
            "render_style": render_style,
            "style_scheme": state.get("style_scheme", {}),
            "style_description": state["options"].get("style_description", ""),
            "title": layout.title,
            "area": round(abs(signed_area(layout.outline)), 1),
            "room_count": quality["room_count"],
            "confidence": layout.confidence,
            "scale_note": layout.scale_note,
            "scale_basis": (state.get("source_alignment") or {}).get("scale_basis"),
            **job_warnings(state, quality["issues"], delivery=delivery),
            "quality": quality,
            **delivery,
            "generation_policy_version": "resilient-generation-v3",
            "consistency": {
                **furniture_report.get("consistency", {}),
                "source_reviewed": bool(
                    confirmation and confirmation.get("method") == "user_review"
                ),
                "confirmation": confirmation,
                "source_kind": state.get("source_kind", "uploaded_plan"),
                "source_sha256": final_source_hash,
            },
            "quality_url": base + "/quality-report.json",
            "consistency_url": base + "/consistency-report.json",
            "model_url": base + "/model.glb",
            "layout_url": base + "/layout.json",
            "source_url": base + "/source.png",
            **(
                {"source_alignment_url": base + "/source-alignment.json"}
                if state.get("source_alignment")
                else {}
            ),
            "recognition_mode": state["options"].get("recognition_mode", "fast"),
            "agents": state.get("agents", []),
            "ai_review": state.get("ai_review", {"status": "not_requested"}),
            "pipeline_metrics": read_metrics(workspace),
            "model": state["options"].get("model"),
            "reasoning_effort": state["options"].get("reasoning_effort"),
            "furniture": furniture_report,
            "parent_id": state.get("parent_id"),
            "operation": state.get("operation"),
            "design_mode": "manual"
            if state.get("operation") == "edit" or state.get("preserve_design")
            else "automatic",
        }
        (workspace / "consistency-report.json").write_text(
            json.dumps(result["consistency"], ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        (workspace / "manifest.json").write_text(
            json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        # 成果包保留自定义要求，style 存实际建模基调。
        layout_path = workspace / "layout.json"
        if layout_path.is_file():
            document = read_project(layout_path)
            document.update(
                creation_mode=state["options"].get("creation_mode"),
                style_choice=state["options"]["style"],
                style_description=state["options"].get("style_description", ""),
            )
            layout_path.write_text(
                json.dumps(document, ensure_ascii=False, indent=2), encoding="utf-8"
            )
        return {"result": result}

    async def publish_preview(state, *, early=False):
        """独立目录发布真实建筑初稿；不写入人工确认，也不开放正式交付。"""
        if early:
            # Cached and very short reviews should not launch an extra builder.
            await asyncio.sleep(0.25)
        job_id = state["job_id"]
        workspace = settings.workspace(job_id)
        layout = Layout.model_validate(state["layout"])
        if not layout.rooms or not layout.walls:
            return
        layout = apply_generation_surfaces(layout, state["options"])
        revision = structure_hash(layout)
        # 家具阶段中断后恢复时，复用本任务已经发布的初稿。
        saved = (await store.get(job_id)).get("result") or {}
        previous = saved.get("preview") or {}
        initial = preview_directory(workspace, previous) if previous.get("snapshot") else None
        if (
            initial is not None
            and previous.get("structure_hash") == revision
            and (initial / "model.glb").is_file()
            and (initial / "layout.json").is_file()
        ):
            if not early and previous.get("under_review"):
                await store.update(
                    job_id, result={**state["result"], "preview": {**previous, "under_review": False}},
                    message_code="rechecked",
                )
            return
        style = state["options"]["style"]
        snapshot = uuid4().hex
        try:
            # 复核前后的文件成对发布，任一步失败都能继续读取上一版。
            with TemporaryDirectory(dir=workspace) as staging:
                pending = Path(staging) / "initial-pending"
                pending.mkdir()
                report = await model_builder(
                    settings,
                    pending,
                    layout,
                    Furnishing(items=[], notes=[]),
                    "natural" if style == "custom" else style,
                    furniture_mode=state["options"].get("furniture_mode", "library"),
                )
                ready = Path(staging) / "ready"
                ready.mkdir()
                for filename in ("model.glb", "layout.json"):
                    (pending / filename).replace(ready / filename)
                (workspace / "initial").mkdir(exist_ok=True)
                ready.rename(workspace / "initial" / snapshot)
        except (OSError, RuntimeError, ValueError):
            logging.getLogger(__name__).warning(
                "Failed to build 3D preview for job %s", job_id, exc_info=True
            )
            return
        if state.get("source_sha256") != await asyncio.to_thread(
            source_hash, workspace / "source.png"
        ):
            raise ValueError(diagnostic("sourceChanged"))
        summary = {
            "title": layout.title,
            "area": round(abs(signed_area(layout.outline)), 1),
            "room_count": len(layout.rooms),
        } if early else state["result"]
        result = {
            **summary,
            "preview": {
                "snapshot": snapshot,
                "model_url": f"/api/jobs/{job_id}/preview/model.glb?v={revision}",
                "layout_url": f"/api/jobs/{job_id}/preview/layout.json?v={revision}",
                "source_reviewed": False,
                "under_review": early,
                "structure_hash": revision,
                "consistency": report.get("consistency", {}),
            },
        }
        await store.update(
            job_id, result=result, message_code="draft"
        )

    async def with_preview(state, operation, *, early=False):
        """Keep preview work scoped to the stage, including on cancellation."""
        task = asyncio.create_task(publish_preview(state, early=early))
        try:
            result = await operation
        except Exception:
            if not early:
                await asyncio.wait({task}, timeout=5)
            raise
        finally:
            if not task.done():
                task.cancel()
            (outcome,) = await asyncio.gather(task, return_exceptions=True)
        if isinstance(outcome, Exception):
            raise outcome
        return result

    async def preview(state):
        return await with_preview(state, furnish(state))

    return build, preview, with_preview

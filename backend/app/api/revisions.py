"""Create a new version from a saved design, a retry or a manual edit."""

import asyncio
import json
from uuid import UUID

from fastapi import HTTPException

from ..consistency import structure_hash
from ..recovery import recoverable_recognition
from ..schemas import (
    Furnishing,
    JobOptions,
    Layout,
    ManualEditRequest,
    RetryRequest,
    validate_furnishing,
)
from .runtime import read_furniture_catalog


def design_seed(previous, layout, furniture, *, inherit_confirmation=True):
    result = previous["result"]
    seed = {
        "layout": layout.model_dump(),
        "furniture": furniture.model_dump(),
        "render_style": result.get("render_style"),
        "style_scheme": result.get("style_scheme", {}),
        "rebuild_of": previous["id"],
        "source_kind": result.get("consistency", {}).get(
            "source_kind", "uploaded_plan"
        ),
    }
    inherited = result.get("consistency", {}).get("confirmation")
    if (
        inherit_confirmation
        and inherited
        and inherited["structure_hash"] == structure_hash(layout)
    ):
        seed["confirmation"] = inherited
    return seed


def install_revision_routes(
    app,
    *,
    settings,
    library,
    public,
    require_job,
    resolve_model,
    enqueue_design,
):
    @app.post("/api/jobs/{job_id}/retry", status_code=201)
    async def retry(
        job_id: UUID,
        changes: RetryRequest | None = None,
    ):
        previous = await require_job(job_id.hex)
        if previous["status"] not in {"failed", "cancelled", "awaiting_review"}:
            raise HTTPException(409, "仅失败或取消的任务可以重试")
        source = settings.workspace(job_id.hex) / "source.png"
        if not source.exists():
            raise HTTPException(409, "原图已丢失，请重新上传")
        seed_path = settings.workspace(job_id.hex) / "rebuild-seed.json"
        options = JobOptions.model_validate(previous["options"])
        if changes and changes.reuse_structure:
            layout = recoverable_recognition(settings, previous)
            if layout is None:
                raise HTTPException(409, "没有可恢复的有效识别结构，请重新识别户型图")
            timed_out = "超时" in (previous.get("error") or "")
            reason = "AI 结构复核超时" if timed_out else "AI 结构复核未完成"
            warning = f"{reason}，已恢复通过几何校验的识别结构。"
            if len(layout.warnings) < 30 and warning not in layout.warnings:
                layout.warnings.append(warning)
            seed = {
                "layout": layout.model_dump(),
                "recovered_structure_of": job_id.hex,
                "ai_review": {
                    "status": "timed_out" if timed_out else "incomplete",
                    "message": warning,
                },
                "agents": [],
            }
            return await enqueue_design(
                previous["name"],
                options,
                source,
                seed=seed,
                message="已恢复识别结构，等待继续生成",
            )
        if changes:
            overrides = changes.model_dump(
                exclude_unset=True, exclude={"reuse_structure", "reidentify"}
            )
            if (
                "model" in overrides
                and overrides["model"] != options.model
                and "reasoning_effort" not in overrides
            ):
                overrides["reasoning_effort"] = None
            options = options.model_copy(update=overrides)
        seed = (
            json.loads(seed_path.read_text(encoding="utf-8"))
            if seed_path.exists()
            else None
        )
        if (
            changes
            or not seed
            or any(
                seed.get(key)
                for key in ("refine_of", "restructure_of", "confirmed_structure")
            )
        ):
            options = await resolve_model(options)
        if changes and changes.reidentify:
            seed = {"reidentify_of": previous["id"]}
        return await enqueue_design(
            previous["name"], options, source, seed=seed, message="已重新加入生成队列"
        )

    @app.post("/api/jobs/{job_id}/rebuild", status_code=201)
    async def rebuild(job_id: UUID, replan: bool = False, restructure: bool = False):
        previous = await require_job(job_id.hex)
        if previous["status"] != "succeeded":
            raise HTTPException(409, "请等待户型生成成功后再更新家具")
        source_dir = settings.workspace(job_id.hex)
        try:
            data = json.loads((source_dir / "layout.json").read_text(encoding="utf-8"))
            layout = Layout.model_validate(
                {key: data[key] for key in Layout.model_fields if key in data}
            )
            furniture = Furnishing.model_validate(
                {"items": data["furniture"], "notes": data.get("furniture_notes", [])}
            )
            validate_furnishing(furniture, layout)
            if not (source_dir / "source.png").exists():
                raise ValueError("原图缺失")
        except (OSError, ValueError, KeyError) as exc:
            raise HTTPException(409, "原始结构数据不完整，请重新上传户型图") from exc
        options = JobOptions.model_validate(previous["options"])
        if options.furniture_mode == "library":
            await asyncio.to_thread(read_furniture_catalog, settings)
        if replan or restructure:
            options = await resolve_model(options)
        seed = design_seed(
            public(previous), layout, furniture, inherit_confirmation=not restructure
        )
        if restructure:
            suffix = "结构复核"
            message = "对照原图复核墙体、门窗与房间连通，再生成新方案"
            seed["restructure_of"] = previous["id"]
        elif replan:
            suffix = "优化方案"
            message = "保留户型结构，重新规划家具与照明"
            seed["refine_of"] = previous["id"]
            # “继续布置”只补缺项，完整方案的“重新规划”仍可重新设计。
            seed["furnishing_resume"] = bool(
                previous["result"].get("quality", {}).get("furnishing_complete")
                is False
                and furniture.items
                and previous["result"].get("quality", {}).get("functional_gaps")
            )
            if seed["furnishing_resume"]:
                quality = previous["result"]["quality"]
                seed["furnishing_targets"] = quality.get(
                    "pending_furniture",
                    [gap["room_id"] for gap in quality["functional_gaps"]],
                )
        else:
            suffix = "效果更新"
            message = "保留布局，更新材质、灯具与三维细节"
            seed["preserve_design"] = bool(
                previous["result"].get("edited_of")
                or previous["result"].get("design_mode") == "manual"
            )
            if (
                previous["result"].get("quality", {}).get("furnishing_complete")
                is False
            ):
                seed["furnishing_status"] = "incomplete"
                seed["furnishing_targets"] = previous["result"]["quality"].get(
                    "pending_furniture", []
                )
        return await enqueue_design(
            f"{previous['name'][:100]} · {suffix}",
            options,
            source_dir / "source.png",
            seed=seed,
            message=message,
        )

    @app.post("/api/jobs/{job_id}/edit", status_code=201)
    async def edit(job_id: UUID, document: ManualEditRequest):
        previous = await require_job(job_id.hex)
        if previous["status"] != "succeeded":
            raise HTTPException(409, "请等待户型生成成功后再进行人工设计")
        document.furniture = await library.resolve_furnishing(document.furniture)
        source = settings.workspace(job_id.hex) / "source.png"
        if not source.is_file():
            raise HTTPException(409, "原始户型图缺失，无法创建设计版本")
        options = JobOptions.model_validate(previous["options"])
        if options.furniture_mode == "library":
            await asyncio.to_thread(read_furniture_catalog, settings)
        seed = design_seed(public(previous), document.layout, document.furniture)
        seed["edited_of"] = previous["id"]
        return await enqueue_design(
            document.name.strip() or "人工设计方案",
            options,
            source,
            seed=seed,
            message="人工设计已保存，正在准备生成新的三维版本",
        )

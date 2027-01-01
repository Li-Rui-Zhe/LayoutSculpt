"""Create a new version from a saved design, a retry or a manual edit."""

import asyncio
from uuid import UUID

from fastapi import Request

from ..consistency import structure_hash
from ..data_schema import IncompatibleData, read_project, read_seed
from ..project_ids import require_stable_ids
from ..project_labels import project_label
from ..public_errors import ApiError, message_entry, unique_messages
from ..recovery import recoverable_recognition
from ..schemas import (
    DesignIntent,
    Furnishing,
    JobOptions,
    Layout,
    ManualEditRequest,
    RetryRequest,
    validate_furnishing,
)
from ..skills import request_language
from ..source_provenance import validate_origin
from ..store import message_fields
from ..workflows.warnings import inherited_messages
from .history import JobResponse
from .runtime import read_furniture_catalog


def validate_saved_design(layout, furniture, raw_intent):
    require_stable_ids(layout, furniture)
    if furniture is not None:
        validate_furnishing(furniture, layout)
    if raw_intent is not None:
        intent = DesignIntent.model_validate(raw_intent)
        intent.by_room(layout)
        return intent


def retry_seed(path):
    """Validate saved inputs before copying them into a new job and its checkpoints."""
    if not path.exists():
        return None
    try:
        seed = read_seed(path)
        validate_origin(seed)
        if "layout" in seed or "furniture" in seed or "design_intent" in seed:
            layout = Layout.model_validate(seed["layout"])
            furniture = Furnishing.model_validate(seed["furniture"]) if "furniture" in seed else None
            validate_saved_design(layout, furniture, seed.get("design_intent"))
        return seed
    except IncompatibleData:
        raise
    except (OSError, TypeError, ValueError, KeyError) as exc:
        raise ApiError(409, "structureMissing") from exc


def design_seed(previous, layout, furniture, *, operation):
    result = previous["result"]
    seed = {
        "layout": layout.model_dump(),
        "layout_messages": inherited_messages(result, "layout", layout.warnings),
        "furniture": furniture.model_dump(),
        "furnishing_messages": inherited_messages(result, "furniture", furniture.notes),
        "render_style": result.get("render_style"),
        "style_scheme": result.get("style_scheme", {}),
        "parent_id": previous["id"],
        "operation": operation,
        "source_kind": result.get("consistency", {}).get(
            "source_kind", "uploaded_plan"
        ),
    }
    quality = result.get("quality", {})
    if quality.get("furnishing_complete") is False:
        seed["furnishing_required"] = True
        seed["furnishing_failure"] = quality.get("furnishing_failure")
    inherited = result.get("consistency", {}).get("confirmation")
    if (
        operation != "restructure"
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
    @app.post("/api/jobs/{job_id}/retry", status_code=201, response_model=JobResponse)
    async def retry(
        job_id: UUID,
        request: Request,
        changes: RetryRequest | None = None,
    ):
        previous = await require_job(job_id.hex)
        if previous["status"] not in {"failed", "cancelled", "awaiting_review"}:
            raise ApiError(409, "retryUnavailable")
        source = settings.workspace(job_id.hex) / "source.png"
        if not source.exists():
            raise ApiError(409, "uploadAgain")
        seed_path = settings.workspace(job_id.hex) / "rebuild-seed.json"
        options = JobOptions.model_validate(previous["options"])
        options.output_language = request_language(request, options.output_language)
        if changes and changes.reuse_structure:
            layout = recoverable_recognition(settings, previous)
            if layout is None:
                raise ApiError(409, "layoutMissing")
            failure = (previous.get("result") or {}).get("failure") or {}
            timed_out = failure.get("code") == "timeout"
            review = message_fields("restoreTimeout" if timed_out else "restoreIncomplete")
            messages = unique_messages([*(message_entry(text) for text in layout.warnings), review])[:30]
            layout.warnings = [entry["message"] for entry in messages]
            seed = {
                "layout": layout.model_dump(),
                "layout_messages": messages,
                "parent_id": job_id.hex,
                "operation": "recover",
                "ai_review": {
                    "status": "timed_out" if timed_out else "incomplete",
                    **review,
                },
                "agents": [],
            }
            return await enqueue_design(
                previous["name"],
                options,
                source,
                seed=seed,
                message_code="recoveredPlan",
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
            {"parent_id": previous["id"], "operation": "reidentify"}
            if changes and changes.reidentify else retry_seed(seed_path)
        )
        if (
            changes or not seed or seed.get("confirmed_structure")
            or seed.get("operation") in {"refine", "restructure", "reidentify"}
        ):
            options = await resolve_model(options)
        return await enqueue_design(
            previous["name"], options, source, seed=seed, message_code="requeued"
        )

    @app.post("/api/jobs/{job_id}/rebuild", status_code=201, response_model=JobResponse)
    async def rebuild(job_id: UUID, request: Request, replan: bool = False, restructure: bool = False):
        previous = await require_job(job_id.hex)
        if previous["status"] != "succeeded":
            raise ApiError(409, "furniturePending")
        source_dir = settings.workspace(job_id.hex)
        try:
            data = read_project(source_dir / "layout.json")
            layout = Layout.model_validate(
                {key: data[key] for key in Layout.model_fields if key in data}
            )
            furniture = Furnishing.model_validate(
                {"items": data["furniture"], "notes": data.get("furniture_notes", [])}
            )
            quality = previous["result"].get("quality", {})
            intent = validate_saved_design(layout, furniture, quality.get("design_intent"))
            if not (source_dir / "source.png").exists():
                raise ValueError("Source image missing")
        except IncompatibleData:
            raise
        except (OSError, ValueError, KeyError) as exc:
            raise ApiError(409, "structureMissing") from exc
        options = JobOptions.model_validate(previous["options"])
        options.output_language = request_language(request, options.output_language)
        if options.furniture_mode == "library":
            await asyncio.to_thread(read_furniture_catalog, settings)
        if replan or restructure:
            options = await resolve_model(options)
        operation = "restructure" if restructure else "refine" if replan else "rebuild"
        seed = design_seed(public(previous), layout, furniture, operation=operation)
        message_code = {"restructure": "restructure", "refine": "replan", "rebuild": "refreshModel"}[operation]
        # “继续布置”只补缺项，完整方案的“重新规划”仍可重新设计。
        if operation == "refine" and seed.get("furnishing_required"):
            seed["furnishing_resume"] = "complete_missing" if furniture.items else "retry_empty"
        if seed.get("furnishing_resume") or operation == "rebuild":
            seed["preserve_design"] = previous["result"].get("design_mode") == "manual"
            if intent:
                seed["design_intent"] = intent.model_dump()
        else:
            seed["layout"].pop("room_uses", None)
        return await enqueue_design(
            previous["name"],
            options,
            source_dir / "source.png",
            seed=seed,
            message_code=message_code,
        )

    @app.post("/api/jobs/{job_id}/edit", status_code=201, response_model=JobResponse)
    async def edit(job_id: UUID, document: ManualEditRequest, request: Request):
        previous = await require_job(job_id.hex)
        if previous["status"] != "succeeded":
            raise ApiError(409, "designPending")
        try:
            await asyncio.to_thread(read_project, settings.workspace(job_id.hex) / "layout.json")
        except IncompatibleData:
            raise
        except (OSError, ValueError) as exc:
            raise ApiError(409, "structureMissing") from exc
        document.furniture = await library.resolve_furnishing(document.furniture)
        source = settings.workspace(job_id.hex) / "source.png"
        if not source.is_file():
            raise ApiError(409, "designSourceMissing")
        options = JobOptions.model_validate(previous["options"])
        options.output_language = request_language(request, options.output_language)
        if options.furniture_mode == "library":
            await asyncio.to_thread(read_furniture_catalog, settings)
        previous_intent = previous["result"].get("quality", {}).get("design_intent")
        intent = DesignIntent.for_saved_layout(document.layout, previous_intent)
        seed = design_seed(public(previous), document.layout, document.furniture, operation="edit")
        if intent:
            seed["design_intent"] = intent.model_dump()
        return await enqueue_design(
            document.name.strip() or project_label("manualPlan"),
            options,
            source,
            seed=seed,
            message_code="edited",
        )

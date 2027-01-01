"""从原图提取结构、复核差异并自动修复几何。"""

import asyncio
import json

from PIL import Image
from shapely.geometry import LineString, box

from ..ai_failures import require_account_access
from ..codex import CodexError
from ..consistency import source_hash, structure_hash
from ..floorplan_evidence import (
    compare_floorplan_mask,
    select_wall_repair_targets,
)
from ..input_quality import SourceImageRejected
from ..layoutlens_install import (
    LayoutLensIssue,
    auto_install,
    needs_download,
    require_model,
)
from ..local_geometry import (
    align_pixels,
    extract_axes,
    geometry_context,
    sparse_evidence,
)
from ..local_structure_repair import (
    choose_repair_regions,
    needs_fresh_read,
)
from ..opening_review import (
    cloud_opening_context,
    mask_aperture_context,
    needs_manual_structure_review,
    plan_opening_review,
)
from ..outline_recesses import (
    detect_outline_recesses,
    layout_recess_findings,
    prioritize_recess_crops,
    recess_findings,
    trim_room_edge_spills,
)
from ..parallel_read import independent_reads
from ..provider_registry import model_provider, needs_local_geometry
from ..public_errors import diagnostic, message_entry, unique_messages
from ..recognition_checkpoint import (
    RecognitionCheckpoint,
    checkpoint_candidate,
)
from ..recognition_contract import RecognitionExtraction, validate_recognition
from ..schemas import (
    Layout,
)
from ..source_evidence import (
    PixelLayoutExtraction,
    SourceEvidence,
    alignment_from_evidence,
    audit_calibration,
    compare_source,
    detail_views,
    image_wall_findings,
    opening_findings,
    pixel_wire,
    refine_estimated_scale,
    save_alignment,
    update_comparison,
    validate_evidence,
)
from ..store import message_fields
from ..wall_evidence import combine_wall_observations
from .structure_repair import create_repair_steps
from .structure_review import create_review_steps


def discard_geometry_prior(provider, outline_checks, review):
    """Require independent opening evidence before acting on a single disputed axis."""
    return len(outline_checks) == 2 or (
        needs_local_geometry(provider)
        and len(outline_checks) == 1
        and review["agreement_count"] == 0
        and review["conflict_count"] >= 3
        and review["possible_missing_count"] >= 3
    )


def create_recognition_nodes(settings, store, run_agent, *, run_floorplan_evidence, outline_pixel_context):
    repair_structure_regions, repair_wall_spans = create_repair_steps(settings, store, run_agent)
    prepare_audit, review, automatic_review = create_review_steps(settings, store, run_agent)

    async def recover_geometry(state, checkpoint, skill, output_type, validate, context, images=None):
        await store.update(state["job_id"], stage_code="repair_geometry", agent_code="geometryAgent",
                           message_code="repair")
        return await run_agent(
            state, "geometry_recovery", skill, output_type,
            {
                **context,
                "candidate": checkpoint.candidate,
                "issues": checkpoint.attempts,
                "task": (
                    "Correct candidate geometry against the image. Preserve recognizable rooms, "
                    "walls and openings and return a complete buildable layout."
                ),
            },
            validate, reference_images=images,
        )

    async def recognize(state):
        if state["options"].get("recognition_mode") == "precise":
            return await recognize_precise(state)
        await store.update(
            state["job_id"],
            stage_code="recognize_structure",
            progress=12,
            agent_code="recognitionAgent",
            message_code="reading",
        )
        agents = []
        try:
            extracted, trace = await run_agent(
                state, "recognition", "floorplan-recognition", RecognitionExtraction,
                {"task": (
                    "Read the actual structure from the image, preserving orientation, "
                    "proportions and all recognizable walls and openings."
                )},
                validate_recognition, artifact="recognition-wire",
            )
        except RecognitionCheckpoint as checkpoint:
            if len(checkpoint.candidate["outline"]) >= 3:
                layout, review = checkpoint_candidate(checkpoint.candidate, checkpoint.attempts)
                if review["can_continue"]:
                    return {"layout": layout, "recognition_review": review, "agents": [checkpoint.trace]}
            agents.append(checkpoint.trace)
            extracted, trace = await recover_geometry(
                state, checkpoint, "floorplan-recognition", RecognitionExtraction, validate_recognition, {},
            )
        workspace = settings.workspace(state["job_id"])
        layout = validate_recognition(RecognitionExtraction.model_validate(extracted)).model_dump()
        (workspace / "recognition.json").write_text(
            json.dumps(layout, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        (workspace / "recognition-meta.json").write_text(
            json.dumps(
                {
                    "source_sha256": source_hash(workspace / "source.png"),
                    "structure_hash": structure_hash(layout),
                }
            ),
            encoding="utf-8",
        )
        return {"layout": layout, "agents": [*agents, trace]}

    async def recognize_precise(state):
        workspace = settings.workspace(state["job_id"])
        source = workspace / "source.png"
        with Image.open(source) as image:
            size = image.size
        message_code = "trace"
        if needs_download(settings.data_dir):
            message_code = "download"
        await store.update(state["job_id"], stage_code="trace_walls", progress=8,
                           message_code=message_code, agent_code="sourceAgent", layoutlens="checking")

        async def read_local():
            try:
                result = await asyncio.to_thread(
                    run_floorplan_evidence, settings.data_dir, source, require_model
                )
            except LayoutLensIssue as issue:
                disabled = not auto_install() and issue.code in {"missing", "runtime"}
                await store.update(
                    state["job_id"],
                    message=diagnostic("continueRecognition", reason=issue.message),
                    agent="LayoutLens",
                    layoutlens="disabled" if disabled else issue.code,
                )
                return None
            if result is None:
                await store.update(
                    state["job_id"], agent="LayoutLens",
                    message_code="noMask",
                    layoutlens="inconclusive",
                )
            return result

        evidence_result, local = await independent_reads(
            run_agent(
                state, "source_evidence", "floorplan-source-evidence", SourceEvidence,
                {"image_size": list(size), "task": "Read source pixels independently without a proposed layout."},
                lambda output: validate_evidence(output, size),
            ),
            read_local(),
        )
        if isinstance(evidence_result, BaseException):
            raise evidence_result
        evidence_data, evidence_trace = evidence_result
        evidence = SourceEvidence.model_validate(evidence_data)
        alignment = alignment_from_evidence(evidence, size)
        alignment["source_sha256"] = source_hash(source)
        primary_evidence = evidence
        structural_prior = evidence_data
        retry_evidence = evidence
        local_context = {}
        provider = model_provider(state["options"].get("model"))
        recesses = []
        contrast_regions = []
        if isinstance(local, BaseException):
            local = None
        mask = None
        if local is not None:
            mask, local_metadata = local
            (regions, decision, disputed_types), recesses = await asyncio.gather(
                asyncio.to_thread(plan_opening_review, evidence, mask, size),
                asyncio.to_thread(detect_outline_recesses, source, mask),
            )
            alignment["local_segmentation"] = {
                **local_metadata, "opening_review": decision, "outline_recesses": recesses,
            }
            if recesses:
                outline_conflicts = recess_findings(evidence.outline_px, recesses)
                regions = prioritize_recess_crops(regions, outline_conflicts)
                local_context["local_exterior_recesses"] = {
                    "confirmed_wall_paths": recesses,
                    "instruction": (
                        "Segmentation and source wall lines locate a three-sided recess. "
                        "path_px follows exterior wall centers A-B-C-D in full-image pixels. "
                        "A and D meet the outer walls, B and C are the inner corners. "
                        "The gap between A and D faces outside. Preserve the step on each side "
                        "and never bridge A to D. Include all three segments in the outline, "
                        "exterior walls and adjacent room boundaries. Refine centers against the crop."
                    ),
                }
                contrast_regions = [
                    finding["box"] for finding in outline_conflicts
                    if any(r.get("low_contrast") and r["box"] == finding["box"] for r in recesses)
                ]
                if contrast_regions:
                    disputed_areas = [box(*region) for region in contrast_regions]
                    structural_prior = {
                        **evidence_data,
                        "outline_px": [],
                        "walls_px": [
                            wall.model_dump() for wall in evidence.walls_px
                            if not any(area.covers(LineString([wall.a, wall.b]))
                                       for area in disputed_areas)
                        ],
                    }
                    local_context["local_exterior_recesses"]["faint_plan_rule"] = (
                        "The first outline was misaligned at a faint recess and has been removed. "
                        "Reconnect the outline using the enhanced grayscale crop in the same "
                        "coordinates and wall centers from path_px. Keep all four points distinct "
                        "from nearby furniture, window sills and projected outline extensions."
                    )
            primary_evidence = evidence.model_copy(update={"regions": regions})
            retry_evidence = evidence.model_copy(update={
                "openings_px": [opening for index, opening in enumerate(evidence.openings_px)
                                if index not in disputed_types],
            })
            outline_context = outline_pixel_context(evidence, mask, size)
            if discard_geometry_prior(provider, outline_context, decision):
                local_report = alignment["local_segmentation"]
                local_report["outline_checks"] = outline_context
                local_report["aperture_candidates"] = mask_aperture_context(mask, size)
                # Keep the independent first read for audit, not as a coordinate
                # constraint for the detailed reader and its retries.
                structural_prior = {
                    **evidence_data, "outline_px": [], "walls_px": [], "openings_px": [],
                }
                retry_evidence = evidence.model_copy(update={"openings_px": []})
                local_context["local_outline_checks"] = {
                    "scans": outline_context,
                    "instruction": (
                        "The first outline and openings conflicted with source pixels and were removed. "
                        "Redraw the exterior boundary using the full-image pixel positions, original "
                        "image and crops. Horizontal scan ranges use x, vertical ranges use y. "
                        "Scans and segmentation boxes are location hints, not outlines or wall centers."
                    ),
                }
                local_context["local_aperture_candidates"] = local_report["aperture_candidates"]
                local_context["local_opening_rule"] = (
                    "Door and window boxes are [left,top,right,bottom] in full-image pixels. "
                    "Check jambs or wall ends for each door candidate. Use arcs only for swing. "
                    "Add confirmed openings to their supporting walls, including openings visible "
                    "outside the boxes. Preserve open passages and balcony recesses and projections."
                )
            elif decision["selected_count"]:
                local_context.update({
                    "local_opening_hints": cloud_opening_context(decision),
                    "local_opening_rule": (
                        "Candidates only locate areas to review. Segmentation can confuse walls, "
                        "windows and doors. Check opening endpoints, double lines, door leaves and "
                        "wall ends in the source image. Read the entire outline and other rooms as usual."
                    ),
                })
            if not needs_local_geometry(provider) and decision["mixed_openings"] and len(outline_context) != 2:
                local_context["mixed_openings"] = decision["mixed_openings"]
                local_context["mixed_opening_rule"] = (
                    "An uncertain opening spans two pixel classes. Each box uses [left,top,right,bottom] "
                    "in full-image pixels. Verify the entire sliding track, overlapping leaves and "
                    "adjacent independent windows. Keep fixed sliding-door panels with the door. "
                    "Use segmentation boxes only for location, relying on the source for classification."
                )
        axes = []
        if needs_local_geometry(provider):
            if mask is not None:
                axes = await asyncio.to_thread(extract_axes, source, mask)
            if axes:
                skeleton = geometry_context(axes, mask, size)
                local_context.pop("local_aperture_candidates", None)
                local_context["local_geometry"] = skeleton
                alignment["local_geometry"] = {"status": "guided", **skeleton}
                await store.update(state["job_id"], message_code="wallSegments", params={"count": len(axes)})
            else:
                reason = "localModelUnavailable" if mask is None else "localWallsInsufficient"
                warning = diagnostic(reason)
                alignment["local_geometry"] = {"status": "fallback", "reason": reason}
                alignment["warnings"].append(warning)
                await store.update(state["job_id"], message=warning)
        images, views = await asyncio.to_thread(
            detail_views, source, workspace, primary_evidence, contrast_regions=contrast_regions
        )
        audit_images, audit_views = images, views
        if local_context and state["options"].get("collaboration"):
            audit_images, audit_views = await asyncio.to_thread(
                detail_views, source, workspace, evidence, prefix="independent-audit"
            )
            alignment["audit_views"] = audit_views
        alignment["views"] = views
        await store.update(
            state["job_id"], stage_code="inspect_rooms", progress=12,
            message_code="roomsWithCrops" if images else "rooms",
            params={"count": len(images)} if images else None,
            agent_code="recognitionAgent",
        )

        def meters(output):
            return validate_recognition(RecognitionExtraction.model_validate(pixel_wire(output, alignment)))

        def verify_pixel_layout(output):
            layout = meters(output)
            differences = opening_findings(layout.model_dump(), retry_evidence, alignment)
            if differences:
                regions = "；".join(
                    f"{f['message']} Full-image pixel bounds: {[round(v) for v in f['box']]}"
                    for f in differences
                )
                raise ValueError(f"Recheck the openings against the original image. Only change features supported by visible evidence. {regions}")

        recognition_agents = []
        checkpoint = None
        prepared_audit = None
        try:
            pixel_read = run_agent(
                state, "recognition_pixels", "floorplan-pixel-recognition", PixelLayoutExtraction,
                {"image_size": list(size), "source_evidence": structural_prior, "image_views": views,
                 "meters_per_pixel": alignment["meters_per_pixel"], "task": "Establish the structural frame, then usable rooms and openings. Use full-image pixels for all 2D points.", **local_context},
                verify_pixel_layout, artifact="recognition-pixels", reference_images=images,
                transform=lambda output: trim_room_edge_spills(output, recesses, alignment["meters_per_pixel"]),
            )
            if state["options"].get("collaboration"):
                await store.update(state["job_id"], message_code="independent")
                pixel_result, audit_result = await independent_reads(
                    pixel_read, prepare_audit(state, size, audit_views, audit_images)
                )
                if isinstance(audit_result, SourceImageRejected):
                    raise audit_result
                if isinstance(audit_result, (CodexError, ConnectionError)):
                    require_account_access(audit_result)
                prepared_audit = ({"status": "incomplete", "exhausted": True}
                                  if isinstance(audit_result, BaseException) else audit_result)
                if isinstance(pixel_result, BaseException):
                    raise pixel_result
                pixels, trace = pixel_result
            else:
                pixels, trace = await pixel_read
            layout = meters(PixelLayoutExtraction.model_validate(pixels)).model_dump()
        except RecognitionCheckpoint as failure:
            try:
                wire = pixel_wire(PixelLayoutExtraction.model_validate(failure.candidate), alignment)
                layout, checkpoint = checkpoint_candidate(wire, failure.attempts)
            except ValueError:
                # Coordinates outside the source image cannot be snapped in model space.
                checkpoint = None
            trace = failure.trace
            if not checkpoint or not checkpoint["can_continue"]:
                recognition_agents.append(trace)
                pixels, trace = await recover_geometry(
                    state, failure, "floorplan-pixel-recognition", PixelLayoutExtraction, meters,
                    {"image_size": list(size), "image_views": views, "source_evidence": structural_prior,
                     "meters_per_pixel": alignment["meters_per_pixel"], **local_context}, images,
                )
                layout = meters(PixelLayoutExtraction.model_validate(pixels)).model_dump()
                checkpoint = None
        if not checkpoint and prepared_audit and prepared_audit["status"] == "completed":
            audit = SourceEvidence.model_validate(prepared_audit["data"])
            refined = audit_calibration(alignment, audit)
            if refined is not alignment:
                try:
                    detailed = PixelLayoutExtraction.model_validate(pixels)
                    candidate = validate_recognition(RecognitionExtraction.model_validate(pixel_wire(detailed, refined)))
                except ValueError:
                    alignment["warnings"].append(diagnostic("alignmentConflict"))
                else:
                    layout, alignment = candidate.model_dump(), refined
                    await store.update(state["job_id"], message_code="calibrated")
        if axes and not checkpoint:
            original = PixelLayoutExtraction.model_validate(pixels)
            if sparse_evidence(original, axes):
                warning = diagnostic("lowWallCoverage")
                alignment["local_geometry"]["status"] = "sparse"
                alignment["warnings"].append(warning)
                await store.update(state["job_id"], message=warning)
            else:
                calibrated, moves = await asyncio.to_thread(
                    align_pixels, original, axes,
                    alignment["meters_per_pixel"], meters, skeleton["openings_px"],
                )
                if moves:
                    pixels = calibrated.model_dump()
                    layout = meters(calibrated).model_dump()
                    alignment["local_geometry"].update(status="aligned", moves=moves)
                    await store.update(state["job_id"], message_code="calibratedFeatures", params={"count": len(moves)})
        if not checkpoint and not evidence.dimensions and not (prepared_audit or {}).get("data", {}).get("dimensions"):
            detailed = PixelLayoutExtraction.model_validate(pixels)
            refined = refine_estimated_scale(detailed, alignment)
            if refined is not alignment:
                # 比例只更新一次，整套坐标与原图映射一起切换。超限时保留已验证的估值。
                try:
                    wire = RecognitionExtraction.model_validate(pixel_wire(detailed, refined))
                    candidate = validate_recognition(wire)
                except ValueError:
                    warning = diagnostic("doorWidthConflict")
                    alignment["warnings"] = [*alignment["warnings"], warning]
                    layout["warnings"] = [warning, *layout["warnings"]][:30]
                else:
                    layout, alignment = candidate.model_dump(), refined
        layout["dimension_basis"] = {
            "source": "image_dimensions" if alignment["scale_basis"]["anchor_count"] else "estimated",
            "anchors": [], "inconsistent": alignment["scale_uncertain"],
        }
        detail_agents = []
        image_findings = None
        local_findings = None
        comparison = await asyncio.to_thread(compare_source, layout, evidence, alignment, source=source)
        if not checkpoint:
            audit = None
            audit_walls = []
            targeted = []
            before_checks = []
            broad_disagreement = False
            mixed_disagreement = False
            local_findings = compare_floorplan_mask(mask, layout, alignment) if local is not None else None
            if prepared_audit and prepared_audit["status"] == "completed":
                audit = SourceEvidence.model_validate(prepared_audit["data"])
                audit_result = await asyncio.to_thread(compare_source, layout, audit, alignment, source=source)
                prepared_audit.update(comparison=audit_result, revision=structure_hash(layout))
                audit_walls = audit_result["findings"]
                broad_disagreement = needs_fresh_read(audit_result)
                mixed_disagreement = local_findings is not None and needs_manual_structure_review(
                    audit_result, local_findings
                )
                if not broad_disagreement and not mixed_disagreement:
                    pixel_checks = await asyncio.to_thread(image_wall_findings, source, layout, alignment, mask=mask)
                    outlines = [f for f in audit_walls if f["code"] == "outline_mismatch" and f.get("box")]
                    recess_checks = layout_recess_findings(layout, alignment)
                    image_findings = pixel_checks + recess_checks
                    before_checks = [comparison["findings"], audit_walls, pixel_checks, recess_checks]
                    targeted = choose_repair_regions(
                        comparison["findings"], audit_walls, pixel_checks, recess_checks + outlines
                    )
            disputed = [f for f in combine_wall_observations(comparison["findings"], audit_walls) if f["blocking"]]
            repaired = None
            if broad_disagreement:
                alignment["local_repair"] = {"status": "recognize_again"}
            elif mixed_disagreement:
                alignment["local_repair"] = {"status": "needs_review"}
            elif targeted:
                if local_findings:
                    targeted = [
                        dict(target, local_segmentation=[
                            finding for finding in local_findings
                            if box(*target["box"]).intersects(box(*finding["box"]))
                        ])
                        for target in targeted
                    ]
                repaired = await repair_structure_regions(state, Layout.model_validate(layout), targeted, before_checks, evidence, audit, alignment, source, mask)
            elif disputed:
                if local is not None:
                    disputed, manual = await asyncio.to_thread(
                        select_wall_repair_targets, mask, layout, alignment, disputed
                    )
                    if manual:
                        alignment["wall_repair_review"] = {
                            "deferred": manual,
                            "selected_count": min(3, len(disputed)),
                        }
                if disputed:
                    candidate = Layout.model_validate(layout)
                    repaired = await repair_wall_spans(state, candidate, disputed[:3], evidence, audit, alignment, source)
            if repaired:
                layout, detail_trace = repaired
                detail_agents.append(detail_trace)
                repair = alignment["local_repair"]
                if structure_hash(layout) == repair["revision"]:
                    repair["status"] = "retained"
                else:
                    repair["status"] = "applied"
                    image_findings = local_findings = None
                    comparison = await asyncio.to_thread(compare_source, layout, evidence, alignment, source=source)
        alignment = update_comparison(alignment, comparison)
        if image_findings is None:
            image_findings = await asyncio.to_thread(image_wall_findings, source, layout, alignment, mask=mask)
            image_findings.extend(layout_recess_findings(layout, alignment))
        alignment["image_findings"] = image_findings
        alignment["findings"].extend(alignment["image_findings"])
        (workspace / "recognition.json").write_text(json.dumps(layout, ensure_ascii=False), encoding="utf-8")
        (workspace / "recognition-meta.json").write_text(json.dumps({"source_sha256": source_hash(source), "structure_hash": structure_hash(layout)}), encoding="utf-8")
        if local is not None:
            if local_findings is None:
                local_findings = compare_floorplan_mask(mask, layout, alignment)
            alignment["local_segmentation"]["findings"] = local_findings
        messages = unique_messages(message_entry(text) for text in layout["warnings"] + alignment["warnings"])[:30]
        layout["warnings"] = [entry["message"] for entry in messages]
        save_alignment(workspace, alignment)
        result = {"layout": layout, "source_alignment": alignment, "source_evidence": evidence_data,
                  "layout_messages": messages,
                  "agents": [evidence_trace, *recognition_agents, trace, *detail_agents]}
        if prepared_audit:
            result["prepared_audit"] = prepared_audit
        if checkpoint:
            result["recognition_review"] = checkpoint
        elif any(f["blocking"] for f in alignment["findings"]):
            result["ai_review"] = {"status": "needs_review", **message_fields("sourceMismatch")}
        return result

    return recognize, review, automatic_review

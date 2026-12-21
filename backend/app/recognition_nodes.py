"""从原图提取结构、复核差异并自动修复几何。"""

import asyncio
import json

from PIL import Image
from shapely.geometry import LineString, box

from .ai_contracts import (
    LayoutReviewPatch,
    apply_review_patch,
)
from .ai_providers import model_provider
from .ai_requests import layout_input
from .architecture import structure_issues, validate_generated_structure
from .automatic_review import (
    apply_evidence_patch,
    combined_review_context,
    covered_by_local_review,
    merged_findings,
)
from .codex import CodexError
from .consistency import source_hash, structure_hash
from .floorplan_evidence import (
    compare_floorplan_mask,
    select_wall_repair_targets,
)
from .input_quality import SourceImageRejected
from .local_geometry import (
    align_pixels,
    extract_axes,
    geometry_context,
    sparse_evidence,
)
from .local_structure_repair import (
    apply_local_structure,
    choose_repair_regions,
    needs_fresh_read,
    outline_regions,
    same_place,
    validate_access,
)
from .opening_review import (
    cloud_opening_context,
    mask_aperture_context,
    needs_manual_structure_review,
    opening_review_bounds,
    plan_opening_review,
)
from .outline_recesses import (
    detect_outline_recesses,
    layout_recess_findings,
    prioritize_recess_crops,
    recess_findings,
    trim_room_edge_spills,
)
from .parallel_read import independent_reads
from .recognition_checkpoint import (
    RecognitionCheckpoint,
    checkpoint_candidate,
)
from .recognition_contract import RecognitionExtraction, validate_recognition
from .resilience import transient_ai_error
from .schemas import (
    Layout,
)
from .source_evidence import (
    DetailRegion,
    PixelLayoutExtraction,
    SourceEvidence,
    alignment_from_evidence,
    compare_source,
    detail_views,
    image_wall_findings,
    opening_findings,
    pixel_wire,
    refine_estimated_scale,
    update_comparison,
    validate_evidence,
)
from .timeouts import timeout_scope
from .wall_evidence import apply_wall_detail, combine_wall_observations


def keeps_original(patch):
    return not (patch.walls or patch.openings or patch.rooms or patch.outline or patch.scale_note)


def create_recognition_nodes(settings, store, run_agent, *, run_floorplan_evidence, outline_pixel_context):
    async def recover_geometry(state, checkpoint, skill, output_type, validate, context, images=None):
        await store.update(state["job_id"], stage="自动修复户型几何", agent="AI 几何修复",
                           message="AI 正对照原图修复无法建模的位置，然后重新校验")
        return await run_agent(
            state, "geometry_recovery", skill, output_type,
            {**context, "candidate": checkpoint.candidate, "issues": checkpoint.attempts,
             "task": "对照原图修正候选结构中的几何错误，保留图上可辨的房间、墙和开口，返回可建模的完整结构。"},
            validate, reference_images=images,
        )

    async def recognize(state):
        if state["options"].get("recognition_mode") == "precise":
            return await recognize_precise(state)
        await store.update(
            state["job_id"],
            stage="识别户型结构",
            progress=12,
            agent="户型识别",
            message="正在检查原图可用性，并读取房间、墙体及门窗",
        )
        agents = []
        try:
            extracted, trace = await run_agent(
                state, "recognition", "floorplan-recognition", RecognitionExtraction,
                {"task": "依据原图识别实际结构，保持原图朝向、比例和全部可辨认墙体门窗"},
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
        await store.update(state["job_id"], stage="定位原图轮廓与墙线", progress=8,
                           message="先沿真实墙线读取外轮廓、凹口与尺寸，不根据房间名称补墙", agent="原图定位")
        evidence_result, local = await independent_reads(
            run_agent(
                state, "source_evidence", "floorplan-source-evidence", SourceEvidence,
                {"image_size": list(size), "task": "独立读取原图像素证据；当前没有任何候选结构"},
                lambda output: validate_evidence(output, size),
            ),
            asyncio.to_thread(run_floorplan_evidence, settings.data_dir, source),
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
                    "instruction": "分割与原图墙线共同定位到三面凹口。path_px 是整图像素中的有序外墙路径 A→B→C→D，A、D 向两侧外墙连接，B、C 是凹口内端。A、D 之间朝图外的空隙是室外，保留两侧高低差，不能画连接 A、D 的直墙。把三个墙段同时落实到外轮廓、外墙和相邻房间边界；核对裁图后微调墙中心。",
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
                        "初读的外轮廓在淡色凹口处偏移，已移除该轮廓。以同坐标灰阶增强裁图"
                        "和 path_px 给出的墙中心点为准，沿原图接回外轮廓。四点横纵坐标不可"
                        "被相邻家具、窗台或外轮廓延长线替代。"
                    )
            primary_evidence = evidence.model_copy(update={"regions": regions})
            retry_evidence = evidence.model_copy(update={
                "openings_px": [opening for index, opening in enumerate(evidence.openings_px)
                                if index not in disputed_types],
            })
            outline_context = outline_pixel_context(evidence, mask, size)
            if len(outline_context) == 2:
                local_report = alignment["local_segmentation"]
                local_report["outline_checks"] = outline_context
                local_report["aperture_candidates"] = mask_aperture_context(mask, size)
                # Both axes have independent pixel disagreement. A weak first
                # geometry read is retained for audit, but is no longer the
                # geometry prior used by the detailed reader and its retries.
                structural_prior = {
                    **evidence_data, "outline_px": [], "walls_px": [], "openings_px": [],
                }
                retry_evidence = evidence.model_copy(update={"openings_px": []})
                local_context["local_outline_checks"] = {
                    "scans": outline_context,
                    "instruction": "第一次读到的外轮廓和洞口坐标与原图像素不一致，已经从本轮输入撤下。请用给定的整图像素位置、原图及裁图重画实际外边界。水平扫描的范围是 x，竖直扫描的范围是 y。扫描和分割框都是定位线索，不能当作最终外轮廓或直接当作墙中心线。",
                }
                local_context["local_aperture_candidates"] = local_report["aperture_candidates"]
                local_context["local_opening_rule"] = "门窗框是原图整图像素 [left,top,right,bottom]。优先复看每个门候选的门垛或墙端，门扇弧线仅用来判断开向。确认后才在所属墙段添加洞口；对未出现框但原图可见的洞口照常补充。保留开放通路和阳台凹凸边界。"
            elif decision["selected_count"]:
                local_context.update({
                    "local_opening_hints": cloud_opening_context(decision),
                    "local_opening_rule": "局部候选只用于定位复核。分割可能混淆墙、窗和门。以局部原图中的洞口端点、双线、门扇和墙端为准；外轮廓和其他房间照常读取。",
                })
            if provider == "codex" and decision["mixed_openings"] and len(outline_context) != 2:
                local_context["mixed_openings"] = decision["mixed_openings"]
                local_context["mixed_opening_rule"] = (
                    "初读的一个不确定洞口跨越了两类像素。每组框是整图像素 [左,上,右,下]。"
                    "沿原图核对推拉轨道的完整跨度、重叠扇和相邻独立窗框，"
                    "不要把推拉门的固定扇拆成窗。分割框仅供定位，以原图为准。"
                )
        axes = []
        if provider == "deepseek":
            if mask is not None:
                axes = await asyncio.to_thread(extract_axes, source, mask)
            if axes:
                skeleton = geometry_context(axes, mask, size)
                local_context.pop("local_aperture_candidates", None)
                local_context["local_geometry"] = skeleton
                alignment["local_geometry"] = {"status": "guided", **skeleton}
                await store.update(state["job_id"], message=f"已提取 {len(axes)} 段本地墙线，结合原图核对房间和门窗")
            else:
                reason = "本地户型模型不可用" if mask is None else "本地实墙线索不足"
                warning = f"{reason}，已使用原有识别流程，建议核对墙体和门窗。"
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
        await store.update(state["job_id"], stage="细读房间与门窗", progress=12,
            message=f"已定位建筑轮廓，结合整图{'和 ' + str(len(images)) + ' 张局部图' if images else ''}读取房间与门窗，再由程序统一换算尺寸", agent="户型识别")

        def meters(output):
            return validate_recognition(RecognitionExtraction.model_validate(pixel_wire(output, alignment)))

        def verify_pixel_layout(output):
            layout = meters(output)
            differences = opening_findings(layout.model_dump(), retry_evidence, alignment)
            if differences:
                regions = "；".join(
                    f"{f['message']} 整图像素范围 {[round(v) for v in f['box']]}"
                    for f in differences
                )
                raise ValueError(f"请重新对照原图检查洞口，仅修改图上有依据的部分。{regions}")

        recognition_agents = []
        checkpoint = None
        prepared_audit = None
        try:
            pixel_read = run_agent(
                state, "recognition_pixels", "floorplan-pixel-recognition", PixelLayoutExtraction,
                {"image_size": list(size), "source_evidence": structural_prior, "image_views": views,
                 "meters_per_pixel": alignment["meters_per_pixel"], "task": "固定建筑骨架，再划分净空房间和安装门窗；所有二维点使用整图像素坐标", **local_context},
                verify_pixel_layout, artifact="recognition-pixels", reference_images=images,
                transform=lambda output: trim_room_edge_spills(output, recesses, alignment["meters_per_pixel"]),
            )
            if state["options"].get("collaboration"):
                await store.update(state["job_id"], message="正在细读房间，同时独立核对原图；两次读取互不参考结果")
                pixel_result, audit_result = await independent_reads(
                    pixel_read, prepare_audit(state, size, audit_views, audit_images)
                )
                if isinstance(audit_result, SourceImageRejected):
                    raise audit_result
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
        if axes and not checkpoint:
            original = PixelLayoutExtraction.model_validate(pixels)
            if sparse_evidence(original, axes):
                warning = "本地墙线覆盖不足，已跳过自动校准，请对照原图检查墙体和门窗。"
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
                    await store.update(state["job_id"], message=f"已根据原图校准 {len(moves)} 处墙线或门窗")
        if not checkpoint and not evidence.dimensions and not (prepared_audit or {}).get("data", {}).get("dimensions"):
            detailed = PixelLayoutExtraction.model_validate(pixels)
            refined = refine_estimated_scale(detailed, alignment)
            if refined is not alignment:
                # 比例只更新一次，整套坐标与原图映射一起切换。超限时保留已验证的估值。
                try:
                    wire = RecognitionExtraction.model_validate(pixel_wire(detailed, refined))
                    candidate = validate_recognition(wire)
                except ValueError:
                    warning = "多扇门按当前比例估算偏窄，门宽推算的比例与结构校验冲突，建议用已知墙长校准家具尺度。"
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
                    outlines = outline_regions(layout, audit, alignment) if audit_result["outline_overlap"] < .9 else []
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
        layout["warnings"] = list(dict.fromkeys(layout["warnings"] + alignment["warnings"]))[:30]
        (workspace / "source-alignment.json").write_text(json.dumps(alignment, ensure_ascii=False), encoding="utf-8")
        result = {"layout": layout, "source_alignment": alignment, "source_evidence": evidence_data,
                  "agents": [evidence_trace, *recognition_agents, trace, *detail_agents]}
        if prepared_audit:
            result["prepared_audit"] = prepared_audit
        if checkpoint:
            result["recognition_review"] = checkpoint
        elif any(f["blocking"] for f in alignment["findings"]):
            result["ai_review"] = {"status": "needs_review", "message": "原图证据与当前识别存在差异。"}
        return result

    async def repair_structure_regions(
        state, candidate, targets, before_checks, evidence, audit, alignment, source, mask
    ):
        # A local patch cannot settle a separate room or wall alignment issue.
        # Give GPT the same crops during final review instead of asking twice.
        combine = (
            model_provider(state["options"].get("model")) == "codex"
            and all(t["code"] in {"opening_mismatch", "weak_image_wall"} for t in targets)
            and any(
                f["blocking"] and f["code"] in {"room_position", "wall_position"}
                for checks in before_checks[:2]
                for f in checks
            )
        )
        pad = max(18, 0.6 / alignment["meters_per_pixel"])
        regions = []
        for finding in targets:
            x0, y0, x1, y1 = opening_review_bounds(finding, alignment) if combine else finding["box"]
            regions.append(DetailRegion(
                box=[
                    max(0, x0 - pad),
                    max(0, y0 - pad),
                    min(alignment["image_width"], x1 + pad),
                    min(alignment["image_height"], y1 + pad),
                ],
                reason=finding["message"],
            ))
        workspace = settings.workspace(state["job_id"])
        images, views = await asyncio.to_thread(
            detail_views,
            source,
            workspace,
            evidence.model_copy(update={"regions": regions}),
            prefix="structure-detail",
        )
        if not images:
            return None
        if combine:
            alignment["local_repair"] = {
                "status": "combined", "revision": structure_hash(candidate),
                "targets": targets, "views": views,
            }
            return None
        await store.update(
            state["job_id"],
            stage="核对并修正局部结构",
            progress=32,
            agent="局部结构修正",
            message="对照门窗、墙线和外轮廓的局部原图；其余结构保留",
        )

        validated = None

        def validate_detail(patch):
            nonlocal validated
            if keeps_original(patch):
                validated = apply_review_patch(candidate, patch).model_dump()
                return
            layout = apply_local_structure(
                candidate, patch, views, alignment
            ).model_dump()
            after_checks = [
                compare_source(layout, evidence, alignment, source=source)["findings"],
                compare_source(layout, audit, alignment, source=source)["findings"],
                image_wall_findings(source, layout, alignment, mask=mask),
                layout_recess_findings(layout, alignment),
            ]
            improved = False
            for before, after in zip(before_checks, after_checks, strict=True):
                old = [f for f in before if f["blocking"]]
                new = [f for f in after if f["blocking"]]
                if any(
                    not any(same_place(f, previous) for previous in old) for f in new
                ):
                    raise ValueError("局部修正引入了新的原图分歧")
                improved |= any(
                    any(same_place(f, target) for target in targets)
                    and not any(same_place(f, current) for current in new)
                    for f in old
                )
            if not improved:
                raise ValueError("局部修正后没有证据表明疑点减少")
            validated = layout

        alignment["local_repair"] = {
            "status": "needs_review", "attempted": True,
            "targets": targets, "revision": structure_hash(candidate),
        }
        try:
            async with timeout_scope(settings.review_timeout, settings.codex_timeout):
                _, trace = await run_agent(
                    state,
                    "structure_detail",
                    "floorplan-review",
                    LayoutReviewPatch,
                    {
                        "task": "复核所列的局部结构疑点。以原图和对应裁图为证据。先核对是否真有墙或门窗，再作最小补丁；开放通道可以缩短误画的延长墙；对照粗外墙线保留真实实墙，门窗须有可辨认的洞口；凸出空间须同时核对外轮廓、墙、房间和出入口。允许只修正有把握的部分，含糊的结构保留待核对。补丁使用布局原有米制坐标。",
                        **({"recess_rule": "path_px 是凹口的三段连续外墙。同步修正外轮廓、墙段和贴邻房间。凹口中部通向室外。用 origin_px 和 meters_per_pixel 换算补丁坐标。"}
                           if any(f["code"] == "outline_recess_mismatch" for f in targets) else {}),
                        "layout": layout_input(candidate),
                        "base_revision": structure_hash(candidate),
                        "local_findings": targets,
                        "image_views": views,
                        "origin_px": alignment["origin_px"],
                        "meters_per_pixel": alignment["meters_per_pixel"],
                    },
                    validate_detail,
                    artifact="structure-detail-patch",
                    reference_images=images,
                )
            return validated, trace
        except (ValueError, TimeoutError, CodexError, ConnectionError):
            return None

    async def repair_wall_spans(state, candidate, findings, evidence, audit, alignment, source):
        # Include both junctions and the adjacent space so a cabinet or doorway can be distinguished.
        pad = max(18, .6 / alignment["meters_per_pixel"])
        regions = []
        for f in findings:
            x0, y0, x1, y1 = f["box"]
            regions.append(DetailRegion(box=[max(0, x0-pad), max(0, y0-pad),
                min(alignment["image_width"], x1+pad), min(alignment["image_height"], y1+pad)], reason=f["message"]))
        workspace = settings.workspace(state["job_id"])
        images, views = await asyncio.to_thread(detail_views, source, workspace,
            evidence.model_copy(update={"regions": regions}), prefix="wall-detail")
        if not images:
            return None
        await store.update(state["job_id"], stage="核对疑似漏墙", progress=32, agent="墙段复核",
                           message="正在对照疑似缺墙的位置及两端交点，检查墙段、门洞和家具边线")

        observations = [evidence, audit] if audit else [evidence]

        def compare(layout):
            return [
                *(compare_source(layout, observed, alignment, source=source)["findings"]
                  for observed in observations),
                layout_recess_findings(layout, alignment),
            ]

        baseline = await asyncio.to_thread(compare, candidate.model_dump())
        validated = None

        def validate_detail(patch):
            nonlocal validated
            if keeps_original(patch):
                validated = apply_review_patch(candidate, patch).model_dump()
                return
            data = apply_wall_detail(candidate, patch, findings, views, alignment).model_dump()
            validate_access(candidate.model_dump(), data)
            checks = compare(data)
            remaining = combine_wall_observations(checks[0], checks[1] if audit else [])
            for target in findings:
                span = LineString(target["span_px"]).buffer(4)
                if any(span.intersection(LineString(f["span_px"])).length >= 8 for f in remaining):
                    raise ValueError("修正后疑点位置仍有墙线缺失")
            for old, new in zip(baseline, checks):
                if any(f["blocking"] and f["code"] != "missing_wall" and f not in old for f in new):
                    raise ValueError("修正引入了新的原图分歧，请核对候选结构")
            validated = data

        alignment["local_repair"] = {
            "status": "needs_review", "attempted": True,
            "targets": findings, "revision": structure_hash(candidate),
        }
        try:
            async with timeout_scope(settings.review_timeout, settings.codex_timeout):
                _, trace = await run_agent(state, "wall_detail", "floorplan-review", LayoutReviewPatch,
                    {"task": "仅复核所列墙段。第一张是整图，其后局部图按 image_views 对应。只补有图像依据的实墙，保留门窗、无门通道和无关结构。能确认时只新增墙段或延长原墙，warnings 留空。拿不准时保留原结构并在 warnings 说明。",
                     "layout": layout_input(candidate), "base_revision": structure_hash(candidate),
                     "local_findings": findings, "image_views": views, "origin_px": alignment["origin_px"],
                     "meters_per_pixel": alignment["meters_per_pixel"]},
                    validate_detail, artifact="wall-detail-patch", reference_images=images)
            return validated, trace
        except (ValueError, TimeoutError, CodexError, ConnectionError):
            return None

    async def review(state):
        if state.get("source_alignment") and state["options"].get("recognition_mode") == "precise":
            return await independent_review(state)
        await store.update(
            state["job_id"],
            stage="复核空间关系",
            progress=40,
            agent="空间复核",
            message="独立 Agent 正在对照原图检查结构",
        )
        candidate = Layout.model_validate(state["layout"])
        payload = {
            "base_revision": structure_hash(candidate),
            "layout": layout_input(candidate),
            "local_findings": structure_issues(candidate),
        }
        try:
            async with timeout_scope(settings.review_timeout, settings.codex_timeout):
                patch, trace = await run_agent(
                    state,
                    "review",
                    "floorplan-review",
                    LayoutReviewPatch,
                    payload,
                    lambda proposed: apply_review_patch(candidate, proposed),
                    artifact="review-patch",
                )
        except (TimeoutError, ValueError, CodexError, ConnectionError) as exc:
            if isinstance(
                exc, (CodexError, ConnectionError)
            ) and not transient_ai_error(exc):
                raise
            validate_generated_structure(candidate)
            status = "timed_out" if isinstance(exc, TimeoutError) else "incomplete"
            reason = "AI 结构复核超时" if status == "timed_out" else "AI 结构复核未完成"
            warning = f"{reason}，已保留通过几何校验的识别结构。"
            if len(candidate.warnings) < 30 and warning not in candidate.warnings:
                candidate.warnings.append(warning)
            await store.update(state["job_id"], agent="空间复核", message=warning)
            return {
                "layout": candidate.model_dump(),
                "ai_review": {
                    "status": status,
                    "message": warning,
                },
            }
        layout = apply_review_patch(candidate, patch)
        (settings.workspace(state["job_id"]) / "review.json").write_text(
            layout.model_dump_json(indent=2), encoding="utf-8"
        )
        return {
            "layout": layout.model_dump(),
            "agents": [trace],
            "ai_review": {
                "status": "completed",
                "method": "validated_patch",
                "summary": patch["summary"],
            },
        }

    async def prepare_audit(state, size, views, images):
        async def read():
            return await run_agent(
                state, "source_audit", "floorplan-source-evidence", SourceEvidence,
                {"image_size": list(size), "image_views": views, "task": "独立读取原图像素证据；不参考之前的识别结果或结论。第一张是整图，局部图按 image_views 对应裁切矩形，局部点需加左上角回到整图。所有输出仍用整图像素坐标。"},
                lambda output: validate_evidence(output, size), reference_images=images,
            )

        # Both attempts share one deadline, even if the pixel read finishes first.
        async with timeout_scope(settings.review_timeout, settings.codex_timeout):
            try:
                data, trace = await read()
            except (ConnectionError, CodexError) as exc:
                if not transient_ai_error(exc):
                    raise
                await store.update(state["job_id"], message="原图复核连接中断，正在单独重试")
                data, trace = await read()
        return {"status": "completed", "data": data, "trace": trace}

    async def independent_review(state):
        workspace = settings.workspace(state["job_id"])
        size = (state["source_alignment"]["image_width"], state["source_alignment"]["image_height"])
        await store.update(state["job_id"], stage="独立对照原图", progress=40,
            message="正在对照独立读图结果，核对外轮廓、房间与门窗洞口", agent="原图复核")
        prepared = state.get("prepared_audit")
        try:
            saved_alignment = state["source_alignment"]
            views = saved_alignment.get("audit_views", saved_alignment.get("views", []))
            prefix = "independent-audit" if "audit_views" in saved_alignment else "recognition-detail"
            images = [workspace / f"{prefix}-{i + 1}.png" for i in range(len(views))]
            if not all(path.is_file() for path in images):
                views, images = [], []
            if saved_alignment.get("source_sha256") != source_hash(workspace / "source.png"):
                raise CodexError("原图已变化，不能复用独立复核")
            if prepared and prepared.get("exhausted"):
                raise CodexError("本次原图复核已结束")
            if not prepared or prepared["status"] != "completed":
                prepared = await prepare_audit(state, size, views, images)
            audit = SourceEvidence.model_validate(prepared["data"])
            validate_evidence(audit, size)
            previous = state["source_alignment"]
            if prepared.get("comparison") and prepared.get("revision") == structure_hash(state["layout"]):
                comparison = prepared["comparison"].copy()
            else:
                comparison = await asyncio.to_thread(compare_source, state["layout"], audit, previous, source=workspace / "source.png")
            comparison["findings"] = merged_findings(previous["findings"], comparison["findings"])
            alignment = update_comparison(previous, comparison, independent=True)
            audit_scale = alignment_from_evidence(audit, size)
            if audit.dimensions and abs(audit_scale["meters_per_pixel"] / alignment["meters_per_pixel"] - 1) > 0.12:
                alignment["findings"].append({"code": "dimension_disagreement", "message": "两次独立读图得到的尺寸比例不一致，请先核对尺寸。", "blocking": True})
            alignment["audit_outline"] = audit.outline_px
            issues = [f["message"] for f in alignment["findings"]]
            needs_resolution = any(f["blocking"] for f in alignment["findings"])
            report = {"status": "needs_review" if needs_resolution else "completed", "method": "independent_source_comparison",
                      "summary": "；".join(issues) if issues else "已完成独立读图对照，未发现达到提示阈值的结构差异；仍建议查看原图叠加结果。"}
            agents = [prepared["trace"]]
        except (TimeoutError, ValueError, CodexError, ConnectionError):
            alignment = state["source_alignment"]
            report = {"status": "incomplete", "method": "independent_source_comparison", "message": "独立读图复核未完成，已保留通过几何校验的识别结构。"}
            agents = []
        (workspace / "source-alignment.json").write_text(json.dumps(alignment, ensure_ascii=False), encoding="utf-8")
        return {"source_alignment": alignment, "ai_review": report, "agents": agents,
                **({"prepared_audit": prepared} if prepared else {})}

    async def automatic_review(state):
        workspace = settings.workspace(state["job_id"])
        candidate = Layout.model_validate(state["layout"])
        if not candidate.rooms or not candidate.walls:
            raise ValueError("AI 修复后仍缺少可建模的房间或墙体")
        checkpoint = state.get("recognition_review") or {}
        previous = state.get("ai_review") or {}
        await store.update(state["job_id"], stage="AI 自动定稿", progress=42, agent="AI 结构定稿",
                           message="正在综合原图和已完成的校验，确定本次建模结构")
        alignment = state.get("source_alignment")
        findings = (alignment or {}).get("findings", [])
        if covered_by_local_review(state):
            retained = alignment["local_repair"]["status"] == "retained"
            incomplete = not retained or previous.get("status") == "incomplete"
            notes = [f["message"] for f in findings if f["blocking"]]
            if previous.get("message"):
                notes.insert(0, previous["message"])
            return {
                "ai_review": {
                    "status": "incomplete" if incomplete else "estimated",
                    "method": "automatic_resolution",
                    "summary": "局部复核未能确认修正，已保留原结构并标注疑点。",
                    "notes": list(dict.fromkeys(notes)),
                },
                "recognition_review": {},
                "agents": [],
            }
        agents = []
        status = previous.get("status")
        selected, selected_alignment = candidate, alignment
        images, detail_context = combined_review_context(alignment, workspace, candidate)

        def validate_decision(patch):
            nonlocal selected, selected_alignment
            selected, selected_alignment = apply_evidence_patch(state, workspace, candidate, patch)

        try:
            async with timeout_scope(settings.review_timeout, settings.codex_timeout):
                patch, trace = await run_agent(
                    state, "automatic_review", "floorplan-review", LayoutReviewPatch,
                    {"task": "根据原图裁定剩余疑点。有明确依据时作最小修正；证据不足时保留可建模结构，将估算写入 warnings。",
                     "layout": layout_input(candidate), "base_revision": structure_hash(candidate),
                     "local_findings": findings, "geometry_checks": structure_issues(candidate),
                     "prior_attempts": checkpoint.get("attempts", []), "adjustments": checkpoint.get("adjustments", []),
                     "origin_px": (alignment or {}).get("origin_px"), "meters_per_pixel": (alignment or {}).get("meters_per_pixel"),
                     **detail_context},
                    validate_decision, reference_images=images,
                )
            candidate, alignment = selected, selected_alignment
            agents.append(trace)
            unresolved = [f for f in (alignment or {}).get("findings", []) if f["blocking"]]
            if previous.get("status") in {"incomplete", "timed_out"}:
                summary = "独立复核未完成，已结合现有原图证据定稿。"
            elif unresolved or patch["warnings"]:
                status = "estimated"
                summary = "平面图已定稿，部分结构按现有原图证据估算。"
            else:
                status = "completed"
                summary = patch["summary"]
        except (TimeoutError, ValueError, CodexError, ConnectionError):
            status = "incomplete"
            summary = "AI 未得到通过校验的进一步修正，已保留当前可建模结构。"
        notes = list(checkpoint.get("adjustments", []))
        notes.extend(f["message"] for f in (alignment or {}).get("findings", []) if f["blocking"])
        if status != "completed":
            notes.insert(0, summary)
        report = {"status": status, "method": "automatic_resolution", "summary": summary,
                  "notes": list(dict.fromkeys(notes))}
        layout = candidate.model_dump()
        (workspace / "recognition.json").write_text(json.dumps(layout, ensure_ascii=False), encoding="utf-8")
        (workspace / "recognition-meta.json").write_text(json.dumps({
            "source_sha256": source_hash(workspace / "source.png"), "structure_hash": structure_hash(candidate),
        }), encoding="utf-8")
        if alignment:
            (workspace / "source-alignment.json").write_text(json.dumps(alignment, ensure_ascii=False), encoding="utf-8")
        return {"layout": layout, "ai_review": report, "recognition_review": {}, "agents": agents,
                **({"source_alignment": alignment} if alignment else {})}

    return recognize, review, automatic_review

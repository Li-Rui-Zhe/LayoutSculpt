"""从原图提取结构、复核差异并自动修复几何。"""

import asyncio
import json

from PIL import Image
from shapely.geometry import LineString, box

from ..ai_failures import require_account_access
from ..ai_providers import model_provider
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
    update_comparison,
    validate_evidence,
)
from ..wall_evidence import combine_wall_observations
from .structure_repair import create_repair_steps
from .structure_review import create_review_steps


def discard_geometry_prior(provider, outline_checks, review):
    """Require independent opening evidence before acting on a single disputed axis."""
    return len(outline_checks) == 2 or (
        provider == "deepseek"
        and len(outline_checks) == 1
        and review["agreement_count"] == 0
        and review["conflict_count"] >= 3
        and review["possible_missing_count"] >= 3
    )


def create_recognition_nodes(settings, store, run_agent, *, run_floorplan_evidence, outline_pixel_context):
    repair_structure_regions, repair_wall_spans = create_repair_steps(settings, store, run_agent)
    prepare_audit, review, automatic_review = create_review_steps(settings, store, run_agent)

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
        message = "先沿真实墙线读取外轮廓、凹口与尺寸，不根据房间名称补墙"
        if needs_download(settings.data_dir):
            message = "正在读图并准备 LayoutLens，首次使用需下载约 93 MiB 模型和推理依赖"
        await store.update(state["job_id"], stage="定位原图轮廓与墙线", progress=8,
                           message=message, agent="原图定位", layoutlens="checking")

        async def read_local():
            try:
                result = await asyncio.to_thread(
                    run_floorplan_evidence, settings.data_dir, source, require_model
                )
            except LayoutLensIssue as issue:
                disabled = not auto_install() and issue.code in {"missing", "runtime"}
                await store.update(
                    state["job_id"],
                    message=f"{issue}本次由 AI 继续识别。",
                    agent="LayoutLens",
                    layoutlens="disabled" if disabled else issue.code,
                )
                return None
            if result is None:
                await store.update(
                    state["job_id"], agent="LayoutLens",
                    message="未能从这张图提取有效的墙体和门窗信息，本次由 AI 继续识别。",
                    layoutlens="inconclusive",
                )
            return result

        evidence_result, local = await independent_reads(
            run_agent(
                state, "source_evidence", "floorplan-source-evidence", SourceEvidence,
                {"image_size": list(size), "task": "独立读取原图像素证据；当前没有任何候选结构"},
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
                    alignment["warnings"].append("独立读图尺寸与可建模结构冲突，已保留原比例，请手动校准。")
                else:
                    layout, alignment = candidate.model_dump(), refined
                    await store.update(state["job_id"], message="已用独立读图中相互吻合的尺寸标注校准全屋比例")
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

    return recognize, review, automatic_review

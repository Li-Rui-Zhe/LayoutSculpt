"""独立读图复核、证据比对及自动审核。"""

import asyncio
import json

from ..ai_contracts import (
    LayoutReviewPatch,
    apply_review_patch,
)
from ..ai_requests import layout_input
from ..architecture import structure_issues, validate_generated_structure
from ..automatic_review import (
    apply_evidence_patch,
    combined_review_context,
    covered_by_local_review,
    merged_findings,
)
from ..ai_failures import require_account_access
from ..codex import CodexError
from ..consistency import source_hash, structure_hash
from ..resilience import transient_ai_error
from ..schemas import (
    Layout,
)
from ..source_evidence import (
    SourceEvidence,
    alignment_from_evidence,
    compare_source,
    update_comparison,
    validate_evidence,
)
from ..timeouts import timeout_scope


def create_review_steps(settings, store, run_agent):
    async def review(state):
        if (
            state.get("source_alignment")
            and state["options"].get("recognition_mode") == "precise"
        ):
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
                state,
                "source_audit",
                "floorplan-source-evidence",
                SourceEvidence,
                {
                    "image_size": list(size),
                    "image_views": views,
                    "task": "独立读取原图像素证据；不参考之前的识别结果或结论。第一张是整图，局部图按 image_views 对应裁切矩形，局部点需加左上角回到整图。所有输出仍用整图像素坐标。尺寸标注必须对应真实尺寸线的两个端点，英寸按每英寸 0.0254 米换算。读不清则留空。",
                },
                lambda output: validate_evidence(output, size),
                reference_images=images,
            )

        # Both attempts share one deadline, even if the pixel read finishes first.
        async with timeout_scope(settings.review_timeout, settings.codex_timeout):
            try:
                data, trace = await read()
            except (ConnectionError, CodexError) as exc:
                if not transient_ai_error(exc):
                    raise
                await store.update(
                    state["job_id"], message="原图复核连接中断，正在单独重试"
                )
                data, trace = await read()
        return {"status": "completed", "data": data, "trace": trace}

    async def independent_review(state):
        workspace = settings.workspace(state["job_id"])
        size = (
            state["source_alignment"]["image_width"],
            state["source_alignment"]["image_height"],
        )
        await store.update(
            state["job_id"],
            stage="独立对照原图",
            progress=40,
            message="正在对照独立读图结果，核对外轮廓、房间与门窗洞口",
            agent="原图复核",
        )
        prepared = state.get("prepared_audit")
        try:
            saved_alignment = state["source_alignment"]
            views = saved_alignment.get("audit_views", saved_alignment.get("views", []))
            prefix = (
                "independent-audit"
                if "audit_views" in saved_alignment
                else "recognition-detail"
            )
            images = [workspace / f"{prefix}-{i + 1}.png" for i in range(len(views))]
            if not all(path.is_file() for path in images):
                views, images = [], []
            if saved_alignment.get("source_sha256") != source_hash(
                workspace / "source.png"
            ):
                raise CodexError("原图已变化，不能复用独立复核")
            if prepared and prepared.get("exhausted"):
                raise CodexError("本次原图复核已结束")
            if not prepared or prepared["status"] != "completed":
                prepared = await prepare_audit(state, size, views, images)
            audit = SourceEvidence.model_validate(prepared["data"])
            validate_evidence(audit, size)
            previous = state["source_alignment"]
            if prepared.get("comparison") and prepared.get(
                "revision"
            ) == structure_hash(state["layout"]):
                comparison = prepared["comparison"].copy()
            else:
                comparison = await asyncio.to_thread(
                    compare_source,
                    state["layout"],
                    audit,
                    previous,
                    source=workspace / "source.png",
                )
            comparison["findings"] = merged_findings(
                previous["findings"], comparison["findings"]
            )
            alignment = update_comparison(previous, comparison, independent=True)
            audit_scale = alignment_from_evidence(audit, size)
            if (
                audit_scale["scale_basis"]["anchor_count"]
                and abs(
                    audit_scale["meters_per_pixel"] / alignment["meters_per_pixel"] - 1
                )
                > 0.05
            ):
                alignment["scale_uncertain"] = True
                alignment["findings"].append(
                    {
                        "code": "dimension_disagreement",
                        "message": "两次独立读图得到的尺寸比例不一致，请先核对尺寸。",
                        "blocking": True,
                    }
                )
            alignment["audit_outline"] = audit.outline_px
            issues = [f["message"] for f in alignment["findings"]]
            needs_resolution = any(f["blocking"] for f in alignment["findings"])
            report = {
                "status": "needs_review" if needs_resolution else "completed",
                "method": "independent_source_comparison",
                "summary": "；".join(issues)
                if issues
                else "已完成独立读图对照，未发现达到提示阈值的结构差异；仍建议查看原图叠加结果。",
            }
            agents = [prepared["trace"]]
        except (TimeoutError, ValueError, CodexError, ConnectionError) as exc:
            require_account_access(exc)
            alignment = state["source_alignment"]
            report = {
                "status": "incomplete",
                "method": "independent_source_comparison",
                "message": "独立读图复核未完成，已保留通过几何校验的识别结构。",
            }
            agents = []
        (workspace / "source-alignment.json").write_text(
            json.dumps(alignment, ensure_ascii=False), encoding="utf-8"
        )
        result = {
            "source_alignment": alignment,
            "ai_review": report,
            "agents": agents,
            **({"prepared_audit": prepared} if prepared else {}),
        }

        if any(f["code"] == "dimension_disagreement" for f in alignment["findings"]):
            layout = state["layout"]
            note = "两次读图的比例不一致，面积和尺寸为估算，请用已知墙长校准。"
            result["layout"] = {
                **layout,
                "scale_note": note,
                "warnings": list(dict.fromkeys([note, *layout.get("warnings", [])]))[:30],
                "dimension_basis": {**(layout.get("dimension_basis") or {}), "inconsistent": True},
            }
        return result

    async def automatic_review(state):
        workspace = settings.workspace(state["job_id"])
        candidate = Layout.model_validate(state["layout"])
        if not candidate.rooms or not candidate.walls:
            raise ValueError("AI 修复后仍缺少可建模的房间或墙体")
        checkpoint = state.get("recognition_review") or {}
        previous = state.get("ai_review") or {}
        await store.update(
            state["job_id"],
            stage="AI 自动定稿",
            progress=42,
            agent="AI 结构定稿",
            message="正在综合原图和已完成的校验，确定本次建模结构",
        )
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
        images, detail_context = combined_review_context(
            alignment, workspace, candidate
        )

        def validate_decision(patch):
            nonlocal selected, selected_alignment
            selected, selected_alignment = apply_evidence_patch(
                state, workspace, candidate, patch
            )
            if (not patch.warnings and structure_hash(selected) == structure_hash(candidate)
                    and any(f["blocking"] and f["code"] == "outline_mismatch" and f.get("box")
                            for f in findings)):
                raise ValueError("未说明局部外轮廓分歧")

        try:
            async with timeout_scope(settings.review_timeout, settings.codex_timeout):
                patch, trace = await run_agent(
                    state,
                    "automatic_review",
                    "floorplan-review",
                    LayoutReviewPatch,
                    {
                        "task": "根据原图裁定剩余疑点。有明确依据时作最小修正；证据不足时保留可建模结构，将估算写入 warnings。",
                        "layout": layout_input(candidate),
                        "base_revision": structure_hash(candidate),
                        "local_findings": findings,
                        "geometry_checks": structure_issues(candidate),
                        "prior_attempts": checkpoint.get("attempts", []),
                        "adjustments": checkpoint.get("adjustments", []),
                        "origin_px": (alignment or {}).get("origin_px"),
                        "meters_per_pixel": (alignment or {}).get("meters_per_pixel"),
                        **detail_context,
                    },
                    validate_decision,
                    reference_images=images,
                )
            changed = structure_hash(selected) != structure_hash(candidate)
            candidate, alignment = selected, selected_alignment
            agents.append(trace)
            unresolved = [
                f for f in (alignment or {}).get("findings", []) if f["blocking"]
            ]
            if previous.get("status") in {"incomplete", "timed_out"}:
                summary = "独立复核未完成，已结合现有原图证据定稿。"
            elif unresolved or patch["warnings"]:
                status = "estimated"
                summary = ("已修正部分结构。" if changed else "本轮未修改结构。") + (
                    f"仍有 {len(unresolved)} 项读图分歧，请对照原图核实。"
                    if unresolved else "部分结构为估算，请对照原图核实。"
                )
            else:
                status = "completed"
                summary = patch["summary"]
        except (TimeoutError, ValueError, CodexError, ConnectionError) as exc:
            require_account_access(exc)
            status = "incomplete"
            summary = "AI 未得到通过校验的进一步修正，已保留当前可建模结构。"
        notes = list(checkpoint.get("adjustments", []))
        notes.extend(
            f["message"] for f in (alignment or {}).get("findings", []) if f["blocking"]
        )
        if status != "completed":
            notes.insert(0, summary)
        report = {
            "status": status,
            "method": "automatic_resolution",
            "blocking_before": sum(bool(f["blocking"]) for f in findings),
            "blocking_after": sum(bool(f["blocking"]) for f in (alignment or {}).get("findings", [])),
            "structure_changed": structure_hash(candidate) != structure_hash(state["layout"]),
            "summary": summary,
            "notes": list(dict.fromkeys(notes)),
        }
        layout = candidate.model_dump()
        (workspace / "recognition.json").write_text(
            json.dumps(layout, ensure_ascii=False), encoding="utf-8"
        )
        (workspace / "recognition-meta.json").write_text(
            json.dumps(
                {
                    "source_sha256": source_hash(workspace / "source.png"),
                    "structure_hash": structure_hash(candidate),
                }
            ),
            encoding="utf-8",
        )
        if alignment:
            (workspace / "source-alignment.json").write_text(
                json.dumps(alignment, ensure_ascii=False), encoding="utf-8"
            )
        return {
            "layout": layout,
            "ai_review": report,
            "recognition_review": {},
            "agents": agents,
            **({"source_alignment": alignment} if alignment else {}),
        }

    return prepare_audit, review, automatic_review

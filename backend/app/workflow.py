"""LangGraph 管理节点与检查点，LangChain 组合提示词、所选 AI 来源与结构解析器。"""

import asyncio
import json
import logging
import operator
import time
from typing import Annotated, TypedDict

from langgraph.graph import END, START, StateGraph

from .agent_runner import create_agent_runner
from .ai_cache import read_metrics, record_metric
from .ai_failures import ai_failure_message, classify_ai_error
from .architecture import structure_issues, validate_generated_structure
from .codex import CodexError
from .consistency import matches_confirmation, source_hash, structure_hash
from .floorplan_evidence import run_floorplan_evidence
from .furnishing_node import create_furnishing_node
from .input_quality import SourceImageRejected
from .modeling import build_model
from .opening_review import outline_pixel_context
from .public_errors import public_message
from .quality import finish_design
from .recognition_nodes import create_recognition_nodes
from .schemas import (
    Furnishing,
    Layout,
    signed_area,
)


class State(TypedDict, total=False):
    job_id: str
    options: dict
    layout: dict
    furniture: dict
    agents: Annotated[list[dict], operator.add]
    result: dict
    rebuild_of: str
    edited_of: str
    refine_of: str
    restructure_of: str
    preserve_design: bool
    imported_project: bool
    confirmed_structure: bool
    awaiting_review: bool
    confirmation: dict
    ai_review: dict
    recovered_structure_of: str
    source_sha256: str
    source_kind: str
    furnishing_status: str
    furnishing_resume: bool
    furnishing_targets: list
    style_scheme: dict
    render_style: str
    recognition_review: dict
    source_alignment: dict
    source_evidence: dict
    prepared_audit: dict
    reidentify_of: str


def create_graph(
    settings,
    store,
    client,
    registry,
    checkpointer,
    model_builder=build_model,
    library=None,
):
    run_agent = create_agent_runner(settings, store, client, registry)
    recognize, review, automatic_review = create_recognition_nodes(
        settings, store, run_agent,
        run_floorplan_evidence=run_floorplan_evidence,
        outline_pixel_context=outline_pixel_context,
    )
    furnish = create_furnishing_node(settings, store, run_agent, library)

    async def prepare_review(state):
        workspace = settings.workspace(state["job_id"])
        if state.get("source_sha256") and state["source_sha256"] != source_hash(
            workspace / "source.png"
        ):
            raise CodexError("原图在处理期间发生变化，请重新识别")
        layout = Layout.model_validate(state["layout"])
        if not layout.rooms or not layout.walls:
            raise ValueError("无法建模，户型缺少房间或墙体")
        validate_generated_structure(layout)
        document = {**layout.model_dump(), "furniture": [], "furniture_notes": []}
        (workspace / "structure.json").write_text(
            json.dumps(document, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        (workspace / "review-seed.json").write_text(
            json.dumps({**state, "awaiting_review": False}, ensure_ascii=False),
            encoding="utf-8",
        )
        return {
            "awaiting_review": state["options"].get("review_mode", "manual") == "manual",
            "result": {
                "title": layout.title,
                "area": round(abs(signed_area(layout.outline)), 1),
                "room_count": len(layout.rooms),
                "scale_note": layout.scale_note,
                "warnings": list(
                    dict.fromkeys(
                        layout.warnings
                        + structure_issues(layout)
                        + (state.get("ai_review") or {}).get("notes", [])
                        + (
                            [state["ai_review"]["message"]]
                            if state.get("ai_review", {}).get("message")
                            else []
                        )
                    )
                ),
                "revision": structure_hash(layout),
                "ai_review": state.get("ai_review", {"status": "not_requested"}),
                **({"source_alignment_url": f"/api/jobs/{state['job_id']}/artifacts/source-alignment.json"} if state.get("source_alignment") else {}),
                "pipeline_metrics": read_metrics(workspace),
                "recovered_structure_of": state.get("recovered_structure_of"),
                "layout_url": f"/api/jobs/{state['job_id']}/artifacts/structure.json",
            },
        }

    async def build(state):
        build_started = time.perf_counter()
        await store.update(
            state["job_id"],
            stage="构建三维模型",
            progress=82,
            agent="GLB 建模",
            message="正在生成真实墙体、门窗及家具模型",
        )
        workspace = settings.workspace(state["job_id"])
        if state.get("source_sha256") and state["source_sha256"] != source_hash(workspace / "source.png"):
            raise ValueError("原图在生成期间发生变化，请重新识别")
        layout = Layout.model_validate(state["layout"])
        automatic = not (state.get("edited_of") or state.get("preserve_design") or state.get("furnishing_resume"))
        layout, furniture, quality = await asyncio.to_thread(
            finish_design,
            layout,
            Furnishing.model_validate(state["furniture"]),
            automatic=automatic,
            requirements=state["options"].get("notes", ""),
        )
        if automatic:
            from .surface_design import apply_generation_surfaces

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
            not matches_confirmation(layout, confirmation, snapshot=state["layout"])
            or confirmation["source_sha256"] != source_hash(workspace / "source.png")
        ):
            raise ValueError("生成前结构或原图发生变化，请重新确认户型结构")
        if confirmation and confirmation["structure_hash"] != structure_hash(layout):
            confirmation = {
                **confirmation,
                "legacy_structure_hash": confirmation["structure_hash"],
                "structure_hash": structure_hash(layout),
            }
        quality["furnishing_complete"] = state.get("furnishing_status") != "incomplete"
        quality["pending_furniture"] = state.get("furnishing_targets", [])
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
        if state.get("source_sha256") and state["source_sha256"] != source_hash(workspace / "source.png"):
            raise ValueError("建模期间原图发生变化，请重新识别")
        if confirmation and confirmation["source_sha256"] != source_hash(
            workspace / "source.png"
        ):
            raise ValueError("建模期间原图发生变化，请重新核对结构")
        record_metric(
            workspace,
            {
                "role": "build",
                "status": "validated",
                "cache_hit": False,
                "elapsed_seconds": round(time.perf_counter() - build_started, 3),
            },
        )
        review_report = state.get("ai_review") or {}
        review_notes = review_report.get("notes", [])
        if review_report.get("message") and review_report.get("status") in {"incomplete", "timed_out"}:
            review_notes = [review_report["message"], *review_notes]
        base = f"/api/jobs/{state['job_id']}/artifacts"
        result = {
            "render_style": render_style,
            "style_scheme": state.get("style_scheme", {}),
            "style_description": state["options"].get("style_description", ""),
            "title": layout.title,
            "area": round(abs(signed_area(layout.outline)), 1),
            "room_count": len(layout.rooms),
            "confidence": layout.confidence,
            "scale_note": layout.scale_note,
            "warnings": list(dict.fromkeys(layout.warnings + furniture.notes + quality["issues"]
                + review_notes)),
            "quality": quality,
            "delivery_notice": (furniture.notes[0] if furniture.notes else "家具布置尚未完成，已保留当前空间，可继续补齐。")
            if not quality["furnishing_complete"]
            else None,
            "delivery_status": "ready"
            if quality["furnishing_complete"]
            else "structure_ready",
            "generation_policy_version": "resilient-generation-v3",
            "consistency": {
                **furniture_report.get("consistency", {}),
                "source_reviewed": bool(
                    confirmation and confirmation.get("method") == "user_review"
                ),
                "confirmation": confirmation,
                "source_kind": state.get("source_kind", "uploaded_plan"),
                "source_sha256": source_hash(workspace / "source.png"),
            },
            "quality_url": base + "/quality-report.json",
            "consistency_url": base + "/consistency-report.json",
            "model_url": base + "/model.glb",
            "layout_url": base + "/layout.json",
            "source_url": base + "/source.png",
            **({"source_alignment_url": base + "/source-alignment.json"} if state.get("source_alignment") else {}),
            "recognition_mode": state["options"].get("recognition_mode", "fast"),
            "agents": state.get("agents", []),
            "ai_review": state.get("ai_review", {"status": "not_requested"}),
            "pipeline_metrics": read_metrics(workspace),
            "model": state["options"].get("model"),
            "reasoning_effort": state["options"].get("reasoning_effort"),
            "furniture": furniture_report,
            "rebuild_of": state.get("rebuild_of"),
            "edited_of": state.get("edited_of"),
            "refine_of": state.get("refine_of"),
            "restructure_of": state.get("restructure_of"),
            "reidentify_of": state.get("reidentify_of"),
            "design_mode": "manual"
            if state.get("edited_of") or state.get("preserve_design")
            else "automatic",
        }
        (workspace / "consistency-report.json").write_text(
            json.dumps(result["consistency"], ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        (workspace / "manifest.json").write_text(
            json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        # 成果包保留自定义要求；style 继续存实际建模基调，兼容旧 GLB 构建器。
        layout_path = workspace / "layout.json"
        if layout_path.is_file():
            document = json.loads(layout_path.read_text(encoding="utf-8"))
            document.update(
                creation_mode=state["options"].get("creation_mode"),
                style_choice=state["options"]["style"],
                style_description=state["options"].get("style_description", ""),
            )
            layout_path.write_text(
                json.dumps(document, ensure_ascii=False, indent=2), encoding="utf-8"
            )
        return {"result": result}

    async def publish_preview(state):
        """独立目录发布真实建筑初稿；不写入人工确认，也不开放正式交付。"""
        job_id = state["job_id"]
        workspace = settings.workspace(job_id)
        layout = Layout.model_validate(state["layout"])
        from .surface_design import apply_generation_surfaces

        layout = apply_generation_surfaces(layout, state["options"])
        initial = workspace / "initial"
        # 家具阶段中断后恢复时，复用本任务已经发布的初稿。
        saved = (await store.get(job_id)).get("result") or {}
        previous = saved.get("preview") or {}
        if (previous.get("structure_hash") == structure_hash(layout)
                and (initial / "model.glb").is_file() and (initial / "layout.json").is_file()):
            return
        pending = workspace / "initial-pending"
        pending.mkdir(exist_ok=True)
        style = state["options"]["style"]
        try:
            report = await model_builder(settings, pending, layout, Furnishing(items=[], notes=[]),
                                         "natural" if style == "custom" else style,
                                         furniture_mode=state["options"].get("furniture_mode", "library"))
        except (OSError, RuntimeError, ValueError):
            logging.getLogger(__name__).warning("任务 %s 未生成三维初稿", job_id, exc_info=True)
            return
        if state.get("source_sha256") != source_hash(workspace / "source.png"):
            raise ValueError("原图在初稿生成期间发生变化，请重新识别")
        initial.mkdir(exist_ok=True)
        # 构建过程不暴露半写文件；重试时上一份可用初稿仍可查看。
        for filename in ("model.glb", "layout.json"):
            (pending / filename).replace(initial / filename)
        result = {**state["result"], "preview": {
            "model_url": f"/api/jobs/{job_id}/preview/model.glb",
            "layout_url": f"/api/jobs/{job_id}/preview/layout.json",
            "source_reviewed": False,
            "structure_hash": structure_hash(layout),
            "consistency": report.get("consistency", {}),
        }}
        await store.update(job_id, result=result, message="三维初稿已可查看，尚未人工核对")

    async def preview(state):
        """结构检查已完成。同步规划家具，正式建模无需等待慢初稿。"""
        task = asyncio.create_task(publish_preview(state))
        try:
            planned = await furnish(state)
        except Exception:
            # 规划失败时尽量给用户留下一份可查看的初稿。
            await asyncio.wait({task}, timeout=5)
            raise
        finally:
            if not task.done():
                task.cancel()
            outcome, = await asyncio.gather(task, return_exceptions=True)
        if isinstance(outcome, Exception):
            raise outcome
        return planned

    graph = StateGraph(State)
    for name, node in [
        ("recognize", recognize),
        ("review", review),
        ("automatic_review", automatic_review),
        ("prepare_review", prepare_review),
        ("preview", preview),
        ("furnish", furnish),
        ("build", build),
    ]:
        graph.add_node(name, node)

    def after_review(state):
        findings = (state.get("source_alignment") or {}).get("findings", [])
        if state.get("recognition_review") or any(f["blocking"] for f in findings):
            return "automatic_review"
        return "prepare_review"

    def after_recognition(state):
        if state.get("recognition_review") and not state.get("source_alignment"):
            return "automatic_review"
        return "review" if state["options"]["collaboration"] else after_review(state)

    def start_stage(state):
        if state.get("confirmed_structure"):
            return "furnish"
        if state.get("recovered_structure_of"):
            return after_review(state)
        if state.get("restructure_of"):
            return "review"
        if state.get("refine_of"):
            return "furnish"
        if state.get("rebuild_of") or state.get("imported_project"):
            return "build"
        return "recognize"

    graph.add_conditional_edges(START, start_stage)
    graph.add_conditional_edges("recognize", after_recognition)
    graph.add_conditional_edges("review", after_review)
    graph.add_edge("automatic_review", "prepare_review")
    graph.add_conditional_edges("prepare_review", lambda state: (
        END if state["awaiting_review"] else "preview"
    ))
    graph.add_edge("preview", "build")
    graph.add_edge("furnish", "build")
    graph.add_edge("build", END)
    return graph.compile(checkpointer=checkpointer)


class JobRunner:
    def __init__(self, graph, store, concurrency, settings=None):
        self.graph = graph
        self.store = store
        self.semaphore = asyncio.Semaphore(concurrency)
        self.tasks = {}
        self.settings = settings
        self.closing = False

    def schedule(self, job_id, *, resume=False):
        if job_id in self.tasks and not self.tasks[job_id].done():
            return
        task = asyncio.create_task(self._run(job_id, resume=resume))
        self.tasks[job_id] = task

        def cleanup(completed):
            if self.tasks.get(job_id) is completed:
                self.tasks.pop(job_id, None)

        task.add_done_callback(cleanup)

    async def _run(self, job_id, *, resume=False):
        try:
            async with self.semaphore:
                seed_path = (
                    self.settings.workspace(job_id) / "rebuild-seed.json"
                    if self.settings
                    else None
                )
                seed = (
                    json.loads(seed_path.read_text(encoding="utf-8"))
                    if seed_path and seed_path.exists()
                    else {}
                )
                if not await self.store.update(
                    job_id,
                    status="running",
                    stage="检查已完成步骤，继续生成"
                    if resume
                    else "应用人工设计，准备三维建模"
                    if seed.get("edited_of")
                    else "对照原图复核结构"
                    if seed.get("restructure_of")
                    else "重新读取原图"
                    if seed.get("reidentify_of")
                    else "复用原布局，准备更新家具"
                    if seed
                    else "准备识别",
                    progress=None if resume else 5,
                ):
                    return
                job = await self.store.get(job_id)
                graph_input = {
                    **seed,
                    "job_id": job_id,
                    "options": job["options"],
                    "agents": seed.get("agents", []),
                    "source_sha256": seed.get("source_sha256")
                    or (seed.get("confirmation") or {}).get("source_sha256")
                    or (
                        source_hash(self.settings.workspace(job_id) / "source.png")
                        if self.settings
                        else None
                    ),
                }
                config = {
                    "configurable": {
                        "thread_id": f"{job_id}:confirmed"
                        if seed.get("confirmed_structure")
                        else job_id
                    },
                    "recursion_limit": 12,
                }
                if resume:
                    checkpoint = await self.graph.aget_state(config)
                    if checkpoint.values:
                        saved = checkpoint.values
                        if (
                            saved.get("job_id") != job_id
                            or saved.get("options") != job["options"]
                            or saved.get("source_sha256")
                            != source_hash(
                                self.settings.workspace(job_id) / "source.png"
                            )
                            or saved.get("confirmation") != seed.get("confirmation")
                        ):
                            raise ValueError(
                                "恢复记录与当前原图、结构确认或参数不一致，请重新核对任务"
                            )
                        # 只继续待完成节点，保留任务已保存的审核选择。
                        graph_input = None
                result = await self.graph.ainvoke(graph_input, config=config)
                if resume and result.get("result", {}).get("model_url"):
                    model = self.settings.workspace(job_id) / "model.glb"
                    if not model.is_file() or model.read_bytes()[:4] != b"glTF":
                        raise ValueError("恢复任务的模型文件缺失或损坏，请重新建模")
                    digest = result["result"].get("consistency", {}).get("model_sha256")
                    if digest and digest != source_hash(model):
                        raise ValueError("恢复任务的模型文件已变化，请重新建模")
                await self.store.update(
                    job_id,
                    status="awaiting_review"
                    if result.get("awaiting_review")
                    else "succeeded",
                    stage="等待确认户型结构" if result.get("awaiting_review") else "生成完成",
                    progress=45 if result.get("awaiting_review") else 100,
                    result=result["result"],
                    message="请对照原图确认平面结构，确认后将自动完成三维生成"
                    if result.get("awaiting_review")
                    else "三维户型已生成，可以在工作台中查看",
                )
        except asyncio.CancelledError:
            await self.store.update(
                job_id,
                status="queued" if self.closing else "cancelled",
                stage="等待服务恢复后继续" if self.closing else "已取消",
                message="已保存已完成的步骤，服务恢复后继续处理"
                if self.closing
                else "任务已停止，原始图片已保留",
            )
            raise
        except SourceImageRejected as exc:
            await self.store.update(
                job_id, status="failed", stage="请更换户型图",
                error=str(exc), message=str(exc),
                result={"input_check": exc.check.model_dump(), "failure": {"code": "input_image_rejected"}},
            )
        except Exception as exc:  # noqa: BLE001 - persist every terminal worker failure
            current = await self.store.get(job_id)
            message = ai_failure_message(exc, current["stage"]) or public_message(
                exc, f"{current['stage']}未完成，请重试；原图和已完成步骤已保留。"
            )
            await self.store.update(
                job_id,
                status="failed",
                stage="生成失败",
                error=message,
                message=message,
                result={**(current.get("result") or {}), "failure": classify_ai_error(exc)},
            )

    async def cancel(self, job_id):
        # 先落库终态，避免生成恰好完成时覆盖用户的取消操作。
        await self.store.update(
            job_id, status="cancelled", stage="已取消", message="任务已取消"
        )
        if task := self.tasks.get(job_id):
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)

    async def close(self):
        self.closing = True
        tasks = list(self.tasks.values())
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)

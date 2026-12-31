"""Job scheduling, durable progress and validation before resuming a checkpoint."""

import asyncio
import json

from langgraph.graph import START

from ..ai_failures import ai_failure_message, classify_ai_error
from ..consistency import source_hash
from ..input_quality import SourceImageRejected
from ..public_errors import (
    diagnostic,
    diagnostic_language,
    public_diagnostic,
    public_message,
)
from ..source_provenance import validate_origin
from .tasks import TaskRegistry


def matches_saved_options(saved, current):
    # 用户可从任务列表重新归类。续跑仍使用检查点中的原始生成选项。
    if not isinstance(saved, dict):
        return False
    original = saved.copy()
    latest = current.copy()
    original.pop("creation_mode", None)
    latest.pop("creation_mode", None)
    return original == latest


def validate_model(path, digest):
    try:
        with path.open("rb") as stream:
            if stream.read(4) != b"glTF":
                raise ValueError(diagnostic("resumeModelMissing"))
        if digest and digest != source_hash(path):
            raise ValueError(diagnostic("resumeModelChanged"))
    except OSError as exc:
        raise ValueError(diagnostic("resumeModelMissing")) from exc


class JobRunner:
    def __init__(self, graph, store, concurrency, settings=None):
        self.graph = graph
        self.store = store
        self.semaphore = asyncio.Semaphore(concurrency)
        self.settings = settings
        self.scheduler = TaskRegistry()

    @property
    def tasks(self):
        return self.scheduler.tasks

    def schedule(self, job_id, *, resume=False):
        self.scheduler.start(job_id, self._run, resume=resume)

    async def _run(self, job_id, *, resume=False):
        token = None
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
                validate_origin(seed)
                if resume:
                    stage = "resume"
                elif seed.get("confirmed_structure"):
                    stage = "confirmed"
                else:
                    stage = {
                        "edit": "apply_edits",
                        "restructure": "review_source",
                        "reidentify": "reread_source",
                    }.get(seed.get("operation"), "reuse_layout" if seed else "prepare")
                if not await self.store.update(
                    job_id,
                    status="running",
                    stage_code=stage,
                    progress=None if stage in {"resume", "confirmed"} else 5,
                ):
                    return
                job = await self.store.get(job_id)
                token = diagnostic_language.set(job["options"].get("output_language", "zh"))
                seed_hash = seed.get("source_sha256") or (
                    seed.get("confirmation") or {}
                ).get("source_sha256")
                current_hash = None
                if self.settings and (resume or not seed_hash):
                    current_hash = await asyncio.to_thread(
                        source_hash, self.settings.workspace(job_id) / "source.png"
                    )
                graph_input = {
                    **seed,
                    "job_id": job_id,
                    "options": job["options"],
                    "agents": seed.get("agents", []),
                    "source_sha256": seed_hash or current_hash,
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
                    saved = checkpoint.values
                    if checkpoint.next == (START,):
                        # Cancellation can land after the input is durable but before
                        # START populates the state. Validate the exact pending input.
                        record = await self.graph.checkpointer.aget(checkpoint.config)
                        saved = record["channel_values"].get(START) if record else None
                    if saved or checkpoint.next:
                        if (
                            not isinstance(saved, dict)
                            or saved.get("job_id") != job_id
                            or not matches_saved_options(
                                saved.get("options"), job["options"]
                            )
                            or saved.get("source_sha256") != current_hash
                            or any(
                                saved.get(key) != seed.get(key)
                                for key in ("confirmation", "parent_id", "operation")
                            )
                        ):
                            raise ValueError(
                                diagnostic("resumeMismatch")
                            )
                        # 只继续待完成节点，保留任务已保存的审核选择。
                        graph_input = None
                result = await self.graph.ainvoke(graph_input, config=config)
                if resume and result.get("result", {}).get("model_url"):
                    model = self.settings.workspace(job_id) / "model.glb"
                    digest = result["result"].get("consistency", {}).get("model_sha256")
                    await asyncio.to_thread(validate_model, model, digest)
                await self.store.update(
                    job_id,
                    status="awaiting_review"
                    if result.get("awaiting_review")
                    else "succeeded",
                    stage_code="review_structure"
                    if result.get("awaiting_review")
                    else "complete",
                    progress=45 if result.get("awaiting_review") else 100,
                    result=result["result"],
                    message_code="confirm"
                    if result.get("awaiting_review")
                    else "complete",
                )
        except asyncio.CancelledError:
            await self.store.update(
                job_id,
                status="queued" if self.scheduler.closing else "cancelled",
                stage_code="await_restart" if self.scheduler.closing else "cancelled",
                message_code="saved"
                if self.scheduler.closing
                else "stopped",
            )
            raise
        except SourceImageRejected as exc:
            await self.store.update(
                job_id,
                status="failed",
                stage_code="replace_source",
                error=str(exc),
                message=str(exc),
                result={
                    "input_check": exc.check.model_dump(),
                    "failure": {"code": "input_image_rejected", **exc.reason.fields()},
                },
            )
        except Exception as exc:  # noqa: BLE001 - persist every terminal worker failure
            current = await self.store.get(job_id)
            failure = classify_ai_error(exc)
            message = ai_failure_message(exc, current["stage"])
            if message:
                failure["error_code"] = "ai_" + failure["code"]
            else:
                message = public_message(exc, diagnostic("jobFailed"))
                cause = public_diagnostic(message)
                if cause:
                    failure.update(cause.fields())
            await self.store.update(
                job_id,
                status="failed",
                stage_code="failed",
                error=message,
                message=message,
                result={
                    **(current.get("result") or {}),
                    "failure": failure,
                },
            )
        finally:
            if token is not None:
                diagnostic_language.reset(token)

    async def cancel(self, job_id):
        # 先落库终态，避免生成恰好完成时覆盖用户的取消操作。
        await self.store.update(
            job_id, status="cancelled", stage_code="cancelled", message_code="cancelled"
        )
        await self.scheduler.cancel(job_id)

    async def close(self):
        await self.scheduler.close()

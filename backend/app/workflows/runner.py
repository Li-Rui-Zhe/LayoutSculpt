"""Job scheduling, durable progress and validation before resuming a checkpoint."""

import asyncio
import json

from ..ai_failures import ai_failure_message, classify_ai_error
from ..consistency import source_hash
from ..input_quality import SourceImageRejected
from ..public_errors import public_message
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
                raise ValueError("恢复任务的模型文件缺失或损坏，请重新建模")
        if digest and digest != source_hash(path):
            raise ValueError("恢复任务的模型文件已变化，请重新建模")
    except OSError as exc:
        raise ValueError("恢复任务的模型文件缺失或损坏，请重新建模") from exc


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
                    if checkpoint.values:
                        saved = checkpoint.values
                        if (
                            saved.get("job_id") != job_id
                            or not matches_saved_options(
                                saved.get("options"), job["options"]
                            )
                            or saved.get("source_sha256") != current_hash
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
                    digest = result["result"].get("consistency", {}).get("model_sha256")
                    await asyncio.to_thread(validate_model, model, digest)
                await self.store.update(
                    job_id,
                    status="awaiting_review"
                    if result.get("awaiting_review")
                    else "succeeded",
                    stage="等待确认户型结构"
                    if result.get("awaiting_review")
                    else "生成完成",
                    progress=45 if result.get("awaiting_review") else 100,
                    result=result["result"],
                    message="请对照原图确认平面结构，确认后将自动完成三维生成"
                    if result.get("awaiting_review")
                    else "三维户型已生成，可以在工作台中查看",
                )
        except asyncio.CancelledError:
            await self.store.update(
                job_id,
                status="queued" if self.scheduler.closing else "cancelled",
                stage="等待服务恢复后继续" if self.scheduler.closing else "已取消",
                message="已保存已完成的步骤，服务恢复后继续处理"
                if self.scheduler.closing
                else "任务已停止，原始图片已保留",
            )
            raise
        except SourceImageRejected as exc:
            await self.store.update(
                job_id,
                status="failed",
                stage="请更换户型图",
                error=str(exc),
                message=str(exc),
                result={
                    "input_check": exc.check.model_dump(),
                    "failure": {"code": "input_image_rejected"},
                },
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
                result={
                    **(current.get("result") or {}),
                    "failure": classify_ai_error(exc),
                },
            )

    async def cancel(self, job_id):
        # 先落库终态，避免生成恰好完成时覆盖用户的取消操作。
        await self.store.update(
            job_id, status="cancelled", stage="已取消", message="任务已取消"
        )
        await self.scheduler.cancel(job_id)

    async def close(self):
        await self.scheduler.close()

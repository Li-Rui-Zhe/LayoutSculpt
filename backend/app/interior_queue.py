"""Single-worker image queue. Public commands serialize gallery and worker transitions."""

import asyncio
import logging
from collections import deque
from uuid import uuid4

from .panorama_reference import panorama_style
from .public_errors import ApiError
from .request_limits import PANORAMA_BATCH_LIMIT

logger = logging.getLogger(__name__)


class InteriorQueue:
    def __init__(self, gallery, run_generation):
        self.gallery = gallery
        self.run_generation = run_generation
        self.lock = asyncio.Lock()
        self.pending = deque()
        self.worker = self.active_id = None
        self.paused_id = self.pause_reason = self.previous_failure = None
        self.closing = False

    def _launch(self, record, reference, guide):
        self.active_id = record["id"]
        self.worker = asyncio.create_task(self.run_generation(record, reference, guide))
        self.worker.add_done_callback(self._schedule_next)

    def _schedule_next(self, task):
        if not self.closing:
            asyncio.create_task(self._advance(task))

    # 调用时持有锁。已开始的房间标注为处理中，待生成的房间保留在磁盘。
    async def _start_next(self):
        if self.pause_reason or self.worker is not None:
            return
        while self.pending:
            identifier = self.pending.popleft()
            try:
                record, reference, guide = await asyncio.to_thread(
                    self.gallery.start, identifier
                )
            except (OSError, ValueError):
                self.previous_failure = None
                try:
                    await asyncio.to_thread(
                        self.gallery.fail,
                        {"id": identifier},
                        "missingView",
                    )
                except (OSError, ValueError):
                    logger.warning("Failed to update queued panorama")
                continue
            self._launch(record, reference, guide)
            break
        else:
            self.previous_failure = None

    async def _handle_failure(self, record, reason):
        # One ambiguous CLI failure can be specific to the room.
        if not reason and not self.previous_failure:
            await asyncio.to_thread(self.gallery.fail, record, "noRender")
            self.previous_failure = record
            return
        reason = reason or "panoramaFailures"
        if await asyncio.to_thread(self.gallery.requeue, record["id"], reason):
            self.paused_id, self.pause_reason = record["id"], reason
            self.pending.appendleft(self.paused_id)
            if (
                self.previous_failure
                and self.previous_failure["batch_id"] == record["batch_id"]
                and not self.previous_failure.get("resubmitted")
            ):
                previous_id = self.previous_failure["id"]
                if await asyncio.to_thread(self.gallery.requeue, previous_id):
                    self.pending.appendleft(previous_id)
        self.previous_failure = None

    async def _advance(self, task):
        async with self.lock:
            if task is self.worker and not self.closing:
                self.worker = self.active_id = None
                try:
                    failure = (
                        None if task.cancelled() or task.exception() else task.result()
                    )
                    if not task.cancelled() and task.exception():
                        logger.warning("Render task stopped unexpectedly")
                    if failure:
                        await self._handle_failure(*failure)
                    else:
                        self.previous_failure = None
                except (OSError, ValueError):
                    logger.warning("Failed to update panorama queue status")
                await self._start_next()

    async def resume(self):
        async with self.lock:
            self.closing = False
            self.worker = self.active_id = None
            self.previous_failure = self.paused_id = self.pause_reason = None
            self.pending.clear()
            saved = await asyncio.to_thread(self.gallery.list, None, True)
            for item in reversed(saved):
                if item["status"] == "queued":
                    self.pending.append(item["id"])
                    if item.get("pause_reason"):
                        self.paused_id, self.pause_reason = (
                            item["id"],
                            item["pause_reason"],
                        )
            await self._start_next()

    async def _cancel_waiting(self, item):
        await asyncio.to_thread(self.gallery.fail, item, "renderStopped")
        self.pending.remove(item["id"])
        if item["id"] == self.paused_id:
            if self.pending:
                self.paused_id = self.pending[0]
                await asyncio.to_thread(
                    self.gallery.requeue, self.paused_id, self.pause_reason
                )
            else:
                self.paused_id = self.pause_reason = None

    async def _cancel_active(self):
        # 持锁切换任务，旧 worker 的完成回调不能重新排入刚取消的房间。
        self.worker.cancel()
        await asyncio.gather(self.worker, return_exceptions=True)
        self.worker = self.active_id = self.previous_failure = None
        await self._start_next()

    async def close(self):
        async with self.lock:
            self.closing = True
            if self.worker is not None and not self.worker.done():
                self.worker.cancel()
                await asyncio.gather(self.worker, return_exceptions=True)

    async def snapshot(self, since):
        async with self.lock:
            # Snapshot before reading: a render may finish during the disk scan.
            revision = f"{self.gallery.revision}:{self.active_id or ''}:{self.pause_reason or ''}"
            if since == revision:
                return None
            items = await asyncio.to_thread(self.gallery.list, self.active_id)
            pause = self.pause_reason
        return revision, items, pause

    async def unpause(self):
        async with self.lock:
            if self.paused_id:
                try:
                    await asyncio.to_thread(self.gallery.requeue, self.paused_id)
                except FileNotFoundError:
                    self.pending.remove(self.paused_id)
                except (OSError, ValueError):
                    raise ApiError(503, "queueRecovery") from None
                self.paused_id = self.pause_reason = None
                await self._start_next()

    async def submit(self, prompt, image, context, guide):
        async with self.lock:
            if self.pause_reason:
                raise ApiError(409, self.pause_reason)
            if self.pending or self.worker is not None:
                raise ApiError(409, "renderBusy")
            try:
                record = await asyncio.to_thread(
                    self.gallery.create, prompt.strip(), image, context, guide
                )
            except (OSError, ValueError):
                raise ApiError(503, "saveRenderFailed") from None
            self._launch(record, image, guide)
        return record

    async def submit_batch(self, prompt, entries, projects):
        async with self.lock:
            if self.pause_reason:
                raise ApiError(409, self.pause_reason)
            existing = await asyncio.to_thread(self.gallery.list, self.active_id)
            occupied = [
                item
                for item in existing
                if item["status"] in ("queued", "generating", "ready")
                and not item["archived"]
                and item["context"].get("framing") == "panorama"
                and item["context"].get("projectId") in projects
            ]

            def already_submitted(context, item):
                old = item["context"]
                return (
                    old.get("roomId") == context["roomId"]
                    and old.get("roomKind") == context.get("roomKind")
                    and panorama_style(old, item["prompt"])
                    == panorama_style(context, prompt)
                )

            remaining = [
                entry
                for entry in entries
                if not any(already_submitted(entry[1], old) for old in occupied)
            ]
            if not remaining:
                return []
            if len(self.pending) + len(remaining) > PANORAMA_BATCH_LIMIT * 4:
                raise ApiError(409, "panoramaQueueFull")
            try:
                records = await asyncio.to_thread(
                    self.gallery.create_batch, prompt.strip(), remaining, uuid4().hex
                )
            except (OSError, ValueError):
                raise ApiError(503, "saveQueueFailed") from None
            # A user may already have retried the first room while the second ran.
            if (
                self.previous_failure
                and self.previous_failure["context"]["projectId"] in projects
                and any(
                    already_submitted(context, self.previous_failure)
                    for _, context, _ in remaining
                )
            ):
                self.previous_failure["resubmitted"] = True
            self.pending.extend(record["id"] for record in records)
            await self._start_next()
            items = await asyncio.to_thread(
                lambda: [
                    self.gallery.public_record(record, self.active_id)
                    for record in records
                ]
            )
        return items

    async def cancel_project(self, project_id):
        async with self.lock:
            # 先清除同方案的等待项，避免取消当前房间后自动启动下一间。
            items = await asyncio.to_thread(self.gallery.list, self.active_id)
            stop_active = False
            for item in items:
                context = item["context"]
                if (
                    context.get("projectId") != project_id
                    or context.get("framing") != "panorama"
                ):
                    continue
                if item["id"] in self.pending:
                    await self._cancel_waiting(item)
                elif item["id"] == self.active_id and item["status"] == "generating":
                    stop_active = True
            if stop_active:
                await self._cancel_active()

    async def cancel_batch(self, batch_id):
        async with self.lock:
            items = await asyncio.to_thread(self.gallery.list, self.active_id, True)
            for item in items:
                if item.get("batch_id") == batch_id.hex and item["id"] in self.pending:
                    await self._cancel_waiting(item)

    async def cancel_image(self, identifier):
        async with self.lock:
            try:
                record = await asyncio.to_thread(self.gallery.read, identifier)
            except (OSError, ValueError):
                raise ApiError(404, "renderNotFound") from None
            if (
                identifier == self.active_id
                and self.worker is not None
                and not self.worker.done()
            ):
                await self._cancel_active()
                record = await asyncio.to_thread(self.gallery.read, identifier)
            elif identifier in self.pending:
                await self._cancel_waiting(record)
                record = await asyncio.to_thread(self.gallery.read, identifier)
            return self.gallery.public_record(record, None)

    async def archive(self, identifier, archived):
        async with self.lock:
            if identifier in self.pending or identifier == self.active_id:
                raise ApiError(409, "stopFirst")
            try:
                await asyncio.to_thread(self.gallery.archive, identifier, archived)
            except (FileNotFoundError, ValueError):
                raise ApiError(404, "renderNotFound") from None
            except OSError:
                raise ApiError(503, "saveArchiveFailed") from None

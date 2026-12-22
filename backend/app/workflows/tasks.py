"""Independent work queues share task ownership and cancellation semantics."""

import asyncio


class TaskRegistry:
    def __init__(self):
        self.tasks = {}
        self.closing = False

    def start(self, identifier, worker, *args, **kwargs):
        current = self.tasks.get(identifier)
        if self.closing or (current and not current.done()):
            return
        task = asyncio.create_task(worker(identifier, *args, **kwargs))
        self.tasks[identifier] = task

        def cleanup(completed):
            # A retry can already own this ID by the time this callback runs.
            if self.tasks.get(identifier) is completed:
                self.tasks.pop(identifier)

        task.add_done_callback(cleanup)

    async def cancel(self, identifier):
        task = self.tasks.get(identifier)
        if task:
            await self._stop([task])

    async def close(self):
        self.closing = True
        await self._stop(list(self.tasks.values()))

    @staticmethod
    async def _stop(tasks):
        for task in tasks:
            # Do not interrupt another cancellation while it persists the state.
            if not task.cancelling():
                task.cancel()
        await asyncio.gather(
            *(asyncio.shield(task) for task in tasks), return_exceptions=True
        )

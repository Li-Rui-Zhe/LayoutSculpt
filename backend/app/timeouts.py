"""可选的等待上限。0 或负数表示不限时，正数才截断。"""

import asyncio
from contextlib import nullcontext


def timeout_scope(*limits):
    positive = [
        value for value in limits if isinstance(value, (int, float)) and value > 0
    ]
    if not positive:
        return nullcontext()
    return asyncio.timeout(min(positive))

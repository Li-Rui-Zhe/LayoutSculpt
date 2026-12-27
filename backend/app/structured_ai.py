"""Shared structured responses for the provider router and local clients."""

import asyncio
import json
import math

from pydantic import ValidationError


class InvalidAIResult(ValueError):
    """A complete response could not be validated. Never include raw output."""

    def __init__(self, message, *, fields=()):
        super().__init__(message)
        self.fields = fields


def unwrap_json(text):
    """Accept a single fenced object, never repair an unfinished response."""
    if not isinstance(text, str):
        raise InvalidAIResult("模型返回的数据格式无效，请返回完整 JSON 对象。")
    text = text.strip()
    if text.startswith("```") and text.endswith("```"):
        text = text[3:-3].strip()
        if text[:4].lower() == "json":
            text = text[4:].lstrip()
    return text


def finite_float(value):
    number = float(value)
    if not math.isfinite(number):
        raise ValueError("non-finite number")
    return number


def parse_structured(text, output_type):
    text = unwrap_json(text)
    try:
        data = json.loads(text, parse_float=finite_float, parse_constant=finite_float)
    except (ValueError, RecursionError):
        raise InvalidAIResult(
            "模型返回的 JSON 不完整或格式错误，请重新返回完整对象。"
        ) from None
    if not isinstance(data, dict):
        raise InvalidAIResult("请返回单个 JSON 对象。")
    try:
        return output_type.model_validate(data)
    except ValidationError as exc:
        # Give the repair turn field locations and rules without echoing model values.
        issues = exc.errors(
            include_url=False, include_input=False, include_context=False
        )
        details = []
        for issue in issues[:6]:
            path = ".".join(map(str, issue["loc"])) or "root"
            if issue["type"] == "extra_forbidden":
                path = "extra field"
            details.append(f"{path}: {issue['type']}")
        # Only top-level schema names are safe for persisted diagnostics.
        fields = sorted({
            issue["loc"][0] for issue in issues[:6]
            if issue["loc"] and issue["loc"][0] in output_type.model_fields
        })
        raise InvalidAIResult(
            "AI 返回的字段未通过校验：" + "；".join(details), fields=fields
        ) from None


async def generate_structured(
    client,
    output_type,
    *,
    workspace,
    prompt,
    instructions,
    model,
    reasoning_effort,
    image=None,
    reference_images=None,
    schema=None,
    on_event=None,
):
    # Some stages send a compact wire schema and validate against a richer model.
    text = await client.generate(
        workspace=workspace,
        image=image,
        **({"reference_images": reference_images} if reference_images else {}),
        prompt=prompt,
        instructions=instructions,
        schema=output_type.model_json_schema() if schema is None else schema,
        model=model,
        reasoning_effort=reasoning_effort,
        on_event=on_event,
    )
    return await asyncio.to_thread(parse_structured, text, output_type)

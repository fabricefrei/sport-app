"""Adapter for any server with an OpenAI-compatible Chat Completions API
(Ollama, llama.cpp server, vLLM, LM Studio, Proton Lumo) on the official `openai` SDK."""

from __future__ import annotations

import json
from typing import Any

import openai

from .base import Message, Provider, ProviderError, ProviderResponse, ToolCall, ToolDef, Usage

_STOP = {
    "stop": "end_turn",
    "tool_calls": "tool_use",
    "function_call": "tool_use",
    "length": "max_tokens",
    "content_filter": "refusal",
}


def to_api_messages(system: str, messages: list[Message]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = [{"role": "system", "content": system}]
    for m in messages:
        if m.role == "assistant":
            msg: dict[str, Any] = {"role": "assistant", "content": m.text or None}
            if m.tool_calls:
                msg["tool_calls"] = [
                    {
                        "id": c.id,
                        "type": "function",
                        "function": {"name": c.name, "arguments": json.dumps(c.arguments)},
                    }
                    for c in m.tool_calls
                ]
            out.append(msg)
        else:
            out += [{"role": "tool", "tool_call_id": r.tool_call_id, "content": r.content} for r in m.tool_results]
            if m.text:
                out.append({"role": "user", "content": m.text})
    return out


def to_api_tools(tools: list[ToolDef]) -> list[dict[str, Any]]:
    return [
        {"type": "function", "function": {"name": t.name, "description": t.description, "parameters": t.input_schema}}
        for t in tools
    ]


def _parse_args(call: Any) -> ToolCall:
    raw = call.function.arguments
    try:
        args = json.loads(raw) if raw and raw.strip() else {}
    except (json.JSONDecodeError, TypeError) as e:
        raise ProviderError(
            f"Tool call {call.function.name!r} had arguments that are not valid JSON: {e}",
            retryable=True,
            code="invalid_tool_arguments",
        ) from e
    if not isinstance(args, dict):
        raise ProviderError(
            f"Tool call {call.function.name!r} arguments must be a JSON object",
            retryable=True,
            code="invalid_tool_arguments",
        )
    return ToolCall(id=call.id, name=call.function.name, arguments=args)


class OpenAICompatibleProvider(Provider):
    name = "openai_compatible"

    def __init__(
        self,
        model: str,
        base_url: str,
        api_key: str | None = None,
        timeout: float | None = None,
        max_retries: int | None = None,
        *,
        client: Any = None,
    ) -> None:
        if not model:
            raise ProviderError("openai_compatible needs a model name", code="config")
        self.model = model
        # Local servers usually ignore the key, but the SDK insists on a non-empty one.
        opts: dict[str, Any] = {k: v for k, v in (("timeout", timeout), ("max_retries", max_retries)) if v is not None}
        self.client = client or openai.OpenAI(base_url=base_url, api_key=api_key or "not-needed", **opts)

    def complete(self, system, messages, tools, max_tokens=16000):
        kwargs: dict[str, Any] = {
            "model": self.model,
            "messages": to_api_messages(system, messages),
            # `max_tokens` is what self-hosted servers understand (OpenAI itself prefers
            # max_completion_tokens).
            "max_tokens": max_tokens,
        }
        if tools:
            kwargs["tools"] = to_api_tools(tools)
        try:
            resp = self.client.chat.completions.create(**kwargs)
        except openai.OpenAIError as e:
            raise ProviderError(f"OpenAI-compatible request failed: {e}", code=type(e).__name__) from e
        if not resp.choices:
            raise ProviderError("Provider returned no choices", retryable=True, code="empty_response")
        choice = resp.choices[0]
        msg = choice.message
        calls = [_parse_args(c) for c in (getattr(msg, "tool_calls", None) or [])]
        text = msg.content or ""
        if getattr(msg, "refusal", None):
            stop = "refusal"
        elif calls:  # many local servers report finish_reason "stop" even with tool calls
            stop = "tool_use"
        else:
            stop = _STOP.get(choice.finish_reason or "", "other")
        u = getattr(resp, "usage", None)
        return ProviderResponse(
            text=text,
            tool_calls=calls,
            stop_reason=stop,
            usage=Usage(getattr(u, "prompt_tokens", 0) or 0, getattr(u, "completion_tokens", 0) or 0),
            message=Message("assistant", text=text, tool_calls=calls),
            model=getattr(resp, "model", None) or self.model,
        )

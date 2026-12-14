"""Anthropic adapter (official `anthropic` SDK).

Follows the current API per the claude-api skill (2026-12): `thinking={"type": "adaptive"}`
(budget_tokens, temperature, top_p, top_k and forced tool_choice are rejected on current models, so
none are sent), effort set explicitly, `refusal` stop reason handled, thinking blocks replayed
unchanged on follow-up turns. Requests are streamed and collected (`get_final_message()`): a week
plan is a long answer, and a plain request of that size can run into HTTP timeouts.

Prompt caching: up to three cache breakpoints per request. The fixed instructions (tools render
before the system prompt, so they are inside this prefix), the user's data block, and the last turn of
the conversation, so each tool round of one chat message reads everything before it from the cache.
Below the model's minimum prefix length (512 tokens on current models) the API silently does not
cache; nothing fails. Cache reads cost a small fraction of normal input, a 5-minute write 1.25 times.

Models: any current Claude model works (the model is a setting). Sonnet 5.5 is the default for the
coach, Haiku 5.5 the cheap choice, Opus 5.5 the strongest of the three.
"""

from __future__ import annotations

import base64
import time
from typing import Any

import anthropic

from .base import Message, Provider, ProviderError, ProviderResponse, SystemPrompt, ToolCall, ToolDef, Usage

DEFAULT_MODEL = "claude-sonnet-5-5"
# Server-side refusal fallback: when a safety classifier declines, the API re-runs the same
# request on Anthropic's recommended fallback model inside the same call (beta header below).
FALLBACK_BETA = "server-side-fallback-2026-07-01"
# Only these models have a server-side fallback. Claude Haiku 5.5 has none: there the parameter
# does nothing ("default") or is a 400 (a model list), so it is not sent for other models.
FALLBACK_MODELS = ("claude-fable-5", "claude-mythos-5", "claude-opus-5", "claude-sonnet-5-5")
# How hard the model works. Set explicitly because the default differs by model (high on Sonnet,
# medium on Opus 5.5 and Haiku 5.5); medium is plenty for planning a training week.
EFFORT = "medium"
EFFORT_MODELS = ("claude-fable-5", "claude-mythos-5", "claude-opus-5", "claude-opus-4-8", "claude-opus-4-7",
                 "claude-opus-4-6", "claude-sonnet-5", "claude-sonnet-4-6", "claude-haiku-5-5")

CACHE = {"type": "ephemeral"}  # 5-minute cache, refreshed on every hit
_CACHEABLE = {"text", "tool_result", "tool_use", "image", "document"}

_STOP = {
    "end_turn": "end_turn",
    "stop_sequence": "end_turn",
    "tool_use": "tool_use",
    "max_tokens": "max_tokens",
    "refusal": "refusal",
}


def _dump(block: Any) -> dict[str, Any]:
    return block.model_dump(mode="json", exclude_none=True)


def _echo_blocks(blocks: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Blocks to send back. After a mid-output fallback, thinking/tool_use blocks before the
    last `fallback` block are omitted, the fallback block itself stays where it was."""
    last = max((i for i, b in enumerate(blocks) if b.get("type") == "fallback"), default=-1)
    if last < 0:
        return blocks
    drop = {"thinking", "redacted_thinking", "tool_use"}
    return [b for i, b in enumerate(blocks) if not (i < last and b.get("type") in drop)]


def to_api_messages(messages: list[Message]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for m in messages:
        if m.role == "assistant":
            if m.provider_data is not None:
                content = _echo_blocks(list(m.provider_data))
            else:
                content = [{"type": "text", "text": m.text}] if m.text else []
                content += [
                    {"type": "tool_use", "id": c.id, "name": c.name, "input": c.arguments}
                    for c in m.tool_calls
                ]
        else:
            # tool_result blocks must come first in the user turn
            content = [
                {
                    "type": "tool_result",
                    "tool_use_id": r.tool_call_id,
                    "content": r.content,
                    **({"is_error": True} if r.is_error else {}),
                }
                for r in m.tool_results
            ]
            content += [
                {"type": "image", "source": {"type": "base64", "media_type": "image/png",
                                             "data": base64.standard_b64encode(png).decode("ascii")}}
                for png in m.images
            ]
            if m.text:
                content.append({"type": "text", "text": m.text})
        if not content:
            continue
        if out and out[-1]["role"] == m.role:  # the API wants alternating roles
            out[-1]["content"] += content
        else:
            out.append({"role": m.role, "content": content})
    return out


def to_api_system(system: str) -> list[dict[str, Any]]:
    """The system prompt as text blocks, each ending a cached prefix: instructions, then the user's data."""
    parts = [system.stable, system.context] if isinstance(system, SystemPrompt) else [system]
    return [{"type": "text", "text": t, "cache_control": CACHE} for t in parts if t]


def mark_last_turn(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Cache breakpoint on the last block of the last turn: the next tool round reuses the whole
    conversation so far. The block is copied, so replayed `provider_data` is never changed."""
    if messages and messages[-1]["content"] and messages[-1]["content"][-1].get("type") in _CACHEABLE:
        content = list(messages[-1]["content"])
        content[-1] = {**content[-1], "cache_control": CACHE}
        messages[-1] = {**messages[-1], "content": content}
    return messages


def to_api_tools(tools: list[ToolDef]) -> list[dict[str, Any]]:
    return [{"name": t.name, "description": t.description, "input_schema": t.input_schema} for t in tools]


class AnthropicProvider(Provider):
    name = "anthropic"
    sees_images = True  # every current Claude model reads pictures

    def __init__(
        self,
        model: str | None = None,
        api_key: str | None = None,
        base_url: str | None = None,
        timeout: float | None = None,
        max_retries: int | None = None,
        *,
        client: Any = None,
        fallback: bool = True,
    ) -> None:
        self.model = model or DEFAULT_MODEL
        self.fallback = fallback
        self.timeout = timeout
        # Seconds; the SDK's default is 10 minutes and 2 retries, far too long for a request a user waits on.
        opts: dict[str, Any] = {k: v for k, v in (("timeout", timeout), ("max_retries", max_retries)) if v is not None}
        self.client = client or anthropic.Anthropic(api_key=api_key or None, base_url=base_url or None, **opts)

    def complete(self, system, messages, tools, max_tokens=16000):
        kwargs: dict[str, Any] = {
            "model": self.model,
            "max_tokens": max_tokens,
            "system": to_api_system(system),
            "messages": mark_last_turn(to_api_messages(messages)),
        }
        if self.model.startswith(EFFORT_MODELS):  # current models; an older one named in Settings gets a plain request
            kwargs["thinking"] = {"type": "adaptive"}
            kwargs["output_config"] = {"effort": EFFORT}
        if tools:
            kwargs["tools"] = to_api_tools(tools)
        if self.fallback and self.model.startswith(FALLBACK_MODELS):
            kwargs["betas"] = [FALLBACK_BETA]
            kwargs["fallbacks"] = "default"
        deadline = time.monotonic() + self.timeout if self.timeout else None
        try:
            with self.client.beta.messages.stream(**kwargs) as stream:
                for _ in stream:  # the HTTP timeout only covers the gap between two chunks: bound the whole answer too
                    if deadline and time.monotonic() > deadline:
                        raise ProviderError(f"Anthropic took longer than {self.timeout:.0f} s", code="APITimeoutError")
                resp = stream.get_final_message()
        except anthropic.APIError as e:
            raise ProviderError(f"Anthropic request failed: {e}", code=type(e).__name__) from e

        blocks = [_dump(b) for b in resp.content]  # thinking blocks included, unchanged
        text = "".join(b.get("text", "") for b in blocks if b.get("type") == "text")
        calls = [
            ToolCall(id=b["id"], name=b["name"], arguments=b.get("input") or {})
            for b in blocks
            if b.get("type") == "tool_use"
        ]
        u = resp.usage
        read = getattr(u, "cache_read_input_tokens", 0) or 0
        write = getattr(u, "cache_creation_input_tokens", 0) or 0
        usage = Usage(
            input_tokens=(getattr(u, "input_tokens", 0) or 0) + read + write,  # input_tokens alone is only the uncached tail
            output_tokens=getattr(u, "output_tokens", 0) or 0,
            cache_read_tokens=read,
            cache_write_tokens=write,
        )
        details = getattr(resp, "stop_details", None)
        return ProviderResponse(
            text=text,
            tool_calls=calls,
            stop_reason=_STOP.get(resp.stop_reason or "", "other"),
            usage=usage,
            message=Message("assistant", text=text, tool_calls=calls, provider_data=blocks),
            model=getattr(resp, "model", self.model) or self.model,
            stop_detail=getattr(details, "category", None) if details else None,
        )

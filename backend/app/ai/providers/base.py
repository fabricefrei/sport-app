"""Provider-neutral types and the one interface every AI provider adapter implements.

Nothing outside app/ai/ may import a provider SDK; the planner only sees these types.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any, Literal

StopReason = Literal["end_turn", "tool_use", "max_tokens", "refusal", "other"]


class ProviderError(Exception):
    """Any failure talking to a provider. `retryable` means the planner may ask again
    (for example a weaker model produced tool arguments that are not valid JSON)."""

    def __init__(self, message: str, *, retryable: bool = False, code: str = "provider_error") -> None:
        super().__init__(message)
        self.retryable = retryable
        self.code = code


@dataclass(frozen=True)
class ToolDef:
    name: str
    description: str
    input_schema: dict[str, Any]


@dataclass(frozen=True)
class ToolCall:
    id: str
    name: str
    arguments: dict[str, Any]


@dataclass(frozen=True)
class ToolResult:
    tool_call_id: str
    content: str
    is_error: bool = False


@dataclass
class Message:
    """One conversation turn.

    user turn: `text` and/or `tool_results` (answers to the previous assistant tool calls), and
    optionally `images` (PNG bytes, shown before the text; only for a provider with `sees_images`).
    assistant turn: `text` and/or `tool_calls`. `provider_data` is opaque, adapter-owned data
    (for Anthropic the raw content blocks incl. thinking) that the adapter replays unchanged.
    """

    role: Literal["user", "assistant"]
    text: str = ""
    tool_calls: list[ToolCall] = field(default_factory=list)
    tool_results: list[ToolResult] = field(default_factory=list)
    images: list[bytes] = field(default_factory=list)
    provider_data: Any = None


@dataclass(frozen=True)
class Usage:
    """`input_tokens` counts every input token, cached or not. The cache fields say how many of them
    were read from or written to a provider's prompt cache (0 where the provider does not report it)."""

    input_tokens: int = 0
    output_tokens: int = 0
    cache_read_tokens: int = 0
    cache_write_tokens: int = 0


class SystemPrompt(str):
    """System text in two parts: `stable` (the fixed instructions) first, then `context` (the user's
    data for this call). It is the plain joined string to every provider; an adapter that can cache a
    prompt prefix (Anthropic) uses the parts to put a cache boundary after each of them."""

    stable: str
    context: str

    def __new__(cls, stable: str, context: str = "") -> SystemPrompt:
        obj = super().__new__(cls, f"{stable}\n\n{context}" if context else stable)
        obj.stable, obj.context = stable, context
        return obj


@dataclass
class ProviderResponse:
    text: str
    tool_calls: list[ToolCall]
    stop_reason: StopReason
    usage: Usage
    message: Message  # the assistant turn to append to the history
    model: str = ""
    stop_detail: str | None = None


class Provider(ABC):
    name: str = "base"
    model: str = ""
    sees_images: bool = False  # True when a user turn may carry pictures

    @abstractmethod
    def complete(
        self,
        system: str,  # may be a SystemPrompt
        messages: list[Message],
        tools: list[ToolDef],
        max_tokens: int = 16000,
    ) -> ProviderResponse:
        """One model call. Raises ProviderError on any failure."""

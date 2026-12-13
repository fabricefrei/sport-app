"""Provider-neutral tool loop. The only entry point the rest of the app uses for AI calls.

The planner never touches the database: tool handlers are passed in. Every provider call is
reported to `recorder`. In manual mode no provider call is ever made.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from pydantic import BaseModel

from .providers.base import Message, Provider, ProviderError, ToolCall, ToolResult, ToolDef
from .tools import ToolArgumentError, tool_defs, validate_args

PROMPT_DIR = Path(__file__).parent / "prompts"


class PlannerError(Exception):
    """The AI could not deliver a valid result. Nothing half-made is ever returned."""


class ManualModeError(PlannerError):
    """AI was requested while the user is in manual mode."""


class ToolRejected(Exception):
    """Raised by a handler to tell the model its (valid) call was refused; the text goes back to it."""


@dataclass(frozen=True)
class UserContext:
    user_id: int | str
    ai_mode: str  # "ai" | "manual"
    data: dict[str, Any] = field(default_factory=dict)  # output of context.build_context


@dataclass(frozen=True)
class CallRecord:
    provider: str
    model: str
    purpose: str
    user_id: int | str
    input_tokens: int
    output_tokens: int
    outcome: str  # ok | tool_use | max_tokens | refusal | error
    error: str | None = None


Recorder = Callable[[CallRecord], None]
Handler = Callable[[BaseModel], Any]


@dataclass
class ToolExecution:
    name: str
    args: BaseModel
    result: Any


@dataclass
class PlannerResult:
    text: str
    executions: list[ToolExecution]
    rounds: int


def load_prompt(name: str) -> str:
    return (PROMPT_DIR / f"{name}.txt").read_text(encoding="utf-8").strip()


_OUTCOME = {"end_turn": "ok", "tool_use": "tool_use", "max_tokens": "max_tokens", "refusal": "refusal"}


def run(
    purpose: str,
    user_context: UserContext,
    request: str,
    tool_handlers: dict[str, Handler],
    recorder: Recorder,
    *,
    provider: Provider,
    system: str | None = None,
    history: list[Message] | None = None,
    tools: list[ToolDef] | None = None,
    max_rounds: int = 8,
    max_invalid_rounds: int = 3,
    max_tokens: int = 16000,
) -> PlannerResult:
    """Run one AI task. Tools offered = those with a handler (or `tools` if given).

    Invalid tool arguments go back to the model as an error result; after `max_invalid_rounds`
    failed rounds in a row, or `max_rounds` provider calls in total, raises PlannerError.
    """
    if user_context.ai_mode != "ai":
        raise ManualModeError("AI is switched off for this user (manual mode)")

    offered = tools if tools is not None else tool_defs(list(tool_handlers))
    system = system if system is not None else load_prompt("planner")
    if user_context.data:
        system += "\n\nUser context (JSON):\n" + json.dumps(user_context.data, ensure_ascii=False, default=str)
    messages = [*(history or []), Message("user", text=request)]
    executions: list[ToolExecution] = []
    invalid_in_a_row = 0

    for round_no in range(1, max_rounds + 1):
        def record(outcome: str, usage=(0, 0), model: str = "", error: str | None = None) -> None:
            recorder(CallRecord(provider.name, model or provider.model, purpose, user_context.user_id,
                                usage[0], usage[1], outcome, error))

        try:
            resp = provider.complete(system, messages, offered, max_tokens)
        except ProviderError as e:
            record("error", error=f"{e.code}: {e}")
            if not e.retryable:
                raise PlannerError(f"AI provider failed: {e}") from e
            invalid_in_a_row += 1
            if invalid_in_a_row >= max_invalid_rounds:
                raise PlannerError(f"AI kept failing after {invalid_in_a_row} tries: {e}") from e
            messages.append(Message("user", text=f"Your last reply could not be used ({e}). "
                                                 "Call the tool again with valid JSON arguments."))
            continue

        record(_OUTCOME.get(resp.stop_reason, "ok"), (resp.usage.input_tokens, resp.usage.output_tokens), resp.model)

        if resp.stop_reason == "refusal":
            raise PlannerError("The AI declined this request" + (f" ({resp.stop_detail})" if resp.stop_detail else ""))
        if resp.stop_reason == "max_tokens":
            raise PlannerError("The AI reply was cut off (max tokens); nothing was saved")
        messages.append(resp.message)
        if not resp.tool_calls:
            return PlannerResult(resp.text, executions, round_no)

        results, pending, any_invalid = [], [], False
        for call in resp.tool_calls:
            outcome = _execute(call, tool_handlers)
            if isinstance(outcome, ToolResult):
                results.append(outcome)
                any_invalid |= outcome.is_error
            else:
                results.append(ToolResult(call.id, json.dumps(outcome.result, default=str)))
                pending.append(outcome)
        executions.extend(pending)
        invalid_in_a_row = invalid_in_a_row + 1 if any_invalid else 0
        if invalid_in_a_row >= max_invalid_rounds:
            raise PlannerError(f"The AI sent invalid tool calls {invalid_in_a_row} times in a row; nothing was saved")
        messages.append(Message("user", tool_results=results))

    raise PlannerError(f"The AI did not finish within {max_rounds} rounds")


def _execute(call: ToolCall, handlers: dict[str, Handler]) -> ToolExecution | ToolResult:
    handler = handlers.get(call.name)
    if handler is None:
        return ToolResult(call.id, f"Tool {call.name!r} is not available here. Available: {', '.join(handlers)}", True)
    try:
        args = validate_args(call.name, call.arguments)
    except ToolArgumentError as e:
        return ToolResult(call.id, str(e), True)
    try:
        return ToolExecution(call.name, args, handler(args))
    except ToolRejected as e:
        return ToolResult(call.id, str(e), True)


def transcribe(user_context: UserContext, audio: bytes, filename: str, mime: str, language: str | None,
               recorder: Recorder, *, transcriber: Any) -> str:
    """Voice input for the coach: audio in, text out. The text is only put in the message box; the user
    reads it and sends it. Manual mode makes no call. The audio is never stored."""
    if user_context.ai_mode != "ai":
        raise ManualModeError("AI is switched off for this user (manual mode)")
    try:
        text = transcriber.transcribe(audio, filename, mime, language)
    except ProviderError as e:
        recorder(CallRecord(transcriber.name, transcriber.model, "voice", user_context.user_id, 0, 0, "error",
                            f"{e.code}: {e}"))
        raise PlannerError(f"Voice input failed: {e}") from e
    recorder(CallRecord(transcriber.name, transcriber.model, "voice", user_context.user_id, 0, 0, "ok"))
    return text

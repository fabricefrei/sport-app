from __future__ import annotations

from app.ai.providers.base import Message, Provider, ProviderError, ProviderResponse, ToolCall, Usage


class FakeProvider(Provider):
    """Replays scripted steps: a ProviderResponse, a list of ToolCall, a str (final text) or an Exception."""

    name = "fake"
    model = "fake-1"

    def __init__(self, steps):
        self.steps = list(steps)
        self.calls: list[dict] = []

    def complete(self, system, messages, tools, max_tokens=16000):
        self.calls.append({"system": system, "messages": list(messages), "tools": tools})
        step = self.steps.pop(0)
        if isinstance(step, Exception):
            raise step
        if isinstance(step, str):
            text, calls, stop = step, [], "end_turn"
        else:
            text, calls, stop = "", step, "tool_use"
        return ProviderResponse(text, calls, stop, Usage(10, 5), Message("assistant", text, list(calls)), "fake-1")


def call(name, args, id="c1"):
    return ToolCall(id, name, args)


class Rec(list):
    def __call__(self, r):
        self.append(r)

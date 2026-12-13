import json
from types import SimpleNamespace as NS

import pytest

from app.ai.providers import get_provider
from app.ai.providers import anthropic as anth
from app.ai.providers import openai_compatible as oai
from app.ai.providers.base import Message, ProviderError, SystemPrompt, ToolCall, ToolDef, ToolResult

TOOL = ToolDef("set_next_weights", "d", {"type": "object", "properties": {}})


class Block(NS):
    def model_dump(self, **kw):
        return {k: v for k, v in vars(self).items() if v is not None}


class Stream:
    """Stands in for the SDK's stream helper: a context manager that yields events and the final message."""

    def __init__(self, make, events=()):
        self.make, self.events = make, events

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def __iter__(self):
        return iter(self.events)

    def get_final_message(self):
        return self.make()


def test_factory():
    assert get_provider("anthropic", api_key="k").model == "claude-sonnet-5-5"
    p = get_provider("openai_compatible", "llama3", "http://localhost:11434/v1")
    assert p.model == "llama3"
    with pytest.raises(ProviderError):
        get_provider("openai_compatible", "m")
    with pytest.raises(ProviderError):
        get_provider("nope")


# ---- Anthropic -----------------------------------------------------------------------------
def anthropic_client(content, stop="tool_use", **extra):
    seen = {}

    def stream(**kw):
        seen.clear()
        seen.update(kw)
        return Stream(lambda: NS(
            content=content, stop_reason=stop, model=kw["model"], stop_details=extra.get("details"),
            usage=NS(input_tokens=100, output_tokens=20, cache_read_input_tokens=5, cache_creation_input_tokens=0)),
            extra.get("events", ()))

    return NS(beta=NS(messages=NS(stream=stream))), seen


def test_anthropic_request_and_response_mapping():
    content = [Block(type="thinking", thinking="hm", signature="sig"),
               Block(type="text", text="ok"),
               Block(type="tool_use", id="tu1", name="set_next_weights", input={"reps": 5})]
    client, seen = anthropic_client(content)
    p = anth.AnthropicProvider(client=client)
    r = p.complete("sys", [Message("user", text="hi")], [TOOL], 1000)
    assert seen["model"] == "claude-sonnet-5-5" and seen["thinking"] == {"type": "adaptive"}
    assert seen["output_config"] == {"effort": "medium"}
    for banned in ("temperature", "top_p", "top_k", "tool_choice", "stream"):
        assert banned not in seen
    assert seen["fallbacks"] == "default" and anth.FALLBACK_BETA in seen["betas"]
    assert seen["tools"][0]["input_schema"] == TOOL.input_schema
    assert r.stop_reason == "tool_use" and r.text == "ok"
    assert r.tool_calls == [ToolCall("tu1", "set_next_weights", {"reps": 5})]
    assert (r.usage.input_tokens, r.usage.output_tokens) == (105, 20)
    # follow-up turn: thinking block replayed unchanged, tool_result first
    client2, seen2 = anthropic_client([Block(type="text", text="done")], "end_turn")
    p.client = client2
    p.complete("sys", [Message("user", text="hi"), r.message,
                       Message("user", text="extra", tool_results=[ToolResult("tu1", "{}"), ToolResult("x", "bad", True)])], [TOOL])
    msgs = seen2["messages"]
    assert msgs[1]["content"][0] == {"type": "thinking", "thinking": "hm", "signature": "sig"}
    assert [b["type"] for b in msgs[2]["content"]] == ["tool_result", "tool_result", "text"]
    assert msgs[2]["content"][1]["is_error"] is True


def test_anthropic_fallback_only_where_the_model_has_one():
    for model, expected in (("claude-opus-5-5", True), ("claude-sonnet-5-5", True), ("claude-fable-5-2", True),
                            ("claude-haiku-5-5", False), ("claude-sonnet-4-6", False)):
        client, seen = anthropic_client([Block(type="text", text="ok")], "end_turn")
        anth.AnthropicProvider(model=model, client=client).complete("s", [Message("user", text="x")], [])
        assert ("fallbacks" in seen) is expected and ("betas" in seen) is expected, model


def test_anthropic_refusal_and_error():
    client, _ = anthropic_client([], "refusal", details=NS(category="cyber"))
    r = anth.AnthropicProvider(client=client).complete("s", [Message("user", text="x")], [])
    assert r.stop_reason == "refusal" and r.stop_detail == "cyber"

    import anthropic
    def boom(**kw):
        raise anthropic.APIError("down", None, body=None)
    with pytest.raises(ProviderError):
        anth.AnthropicProvider(client=NS(beta=NS(messages=NS(stream=boom)))).complete("s", [Message("user", text="x")], [])


def test_anthropic_request_differs_by_model_and_the_whole_answer_has_a_deadline():
    client, seen = anthropic_client([Block(type="text", text="ok")], "end_turn")
    anth.AnthropicProvider("claude-haiku-5-5", client=client).complete("s", [Message("user", text="x")], [])
    assert "fallbacks" not in seen and "betas" not in seen  # Haiku 5.5 has no server-side fallback
    assert seen["thinking"] == {"type": "adaptive"} and seen["output_config"] == {"effort": "medium"}
    anth.AnthropicProvider("claude-opus-5-5", client=client).complete("s", [Message("user", text="x")], [])
    assert seen["fallbacks"] == "default"
    anth.AnthropicProvider("claude-haiku-4-5", client=client).complete("s", [Message("user", text="x")], [])
    assert "thinking" not in seen and "output_config" not in seen and "fallbacks" not in seen

    slow, _ = anthropic_client([], "end_turn", events=iter(range(3)))
    with pytest.raises(ProviderError) as e:
        anth.AnthropicProvider(client=slow, timeout=-1).complete("s", [Message("user", text="x")], [])
    assert e.value.code == "APITimeoutError"


def test_anthropic_prompt_caching_breakpoints_and_usage():
    content = [Block(type="thinking", thinking="hm", signature="sig"),
               Block(type="tool_use", id="tu1", name="set_next_weights", input={})]
    client, seen = anthropic_client(content)
    p = anth.AnthropicProvider(client=client)
    r = p.complete(SystemPrompt("rules", "User context (JSON):\n{}"), [Message("user", text="hi")], [TOOL])
    # instructions and user data are separate cached blocks; together they are the same text as before
    assert seen["system"] == [{"type": "text", "text": "rules", "cache_control": anth.CACHE},
                              {"type": "text", "text": "User context (JSON):\n{}", "cache_control": anth.CACHE}]
    assert seen["messages"][-1]["content"][-1] == {"type": "text", "text": "hi", "cache_control": anth.CACHE}
    assert (r.usage.input_tokens, r.usage.cache_read_tokens, r.usage.cache_write_tokens) == (105, 5, 0)
    # next tool round: the marker moves to the newest turn, earlier turns and replayed blocks stay unmarked
    p.complete("rules", [Message("user", text="hi"), r.message, Message("user", tool_results=[ToolResult("tu1", "{}")])], [TOOL])
    assert seen["system"] == [{"type": "text", "text": "rules", "cache_control": anth.CACHE}]
    msgs = seen["messages"]
    assert "cache_control" not in msgs[0]["content"][-1]
    assert all("cache_control" not in b for b in msgs[1]["content"]) and "cache_control" not in r.message.provider_data[-1]
    assert msgs[2]["content"][-1]["type"] == "tool_result" and msgs[2]["content"][-1]["cache_control"] == anth.CACHE
    assert len([b for m in msgs for b in m["content"] if "cache_control" in b]) + len(seen["system"]) <= 4


def test_system_prompt_is_the_joined_text_for_every_provider():
    s = SystemPrompt("rules", "ctx")
    assert s == "rules\n\nctx" and (s.stable, s.context) == ("rules", "ctx")
    assert SystemPrompt("rules") == "rules"
    client, seen = openai_client(NS(content="ok", refusal=None, tool_calls=None))
    oai.OpenAICompatibleProvider("llama3", "http://x/v1", client=client).complete(s, [Message("user", text="hi")], [])
    assert seen["messages"][0] == {"role": "system", "content": "rules\n\nctx"}
    assert "cache_control" not in json.dumps(seen["messages"])


def test_anthropic_merges_consecutive_user_turns_and_fallback_echo():
    out = anth.to_api_messages([Message("user", text="a"), Message("user", text="b")])
    assert len(out) == 1 and len(out[0]["content"]) == 2
    blocks = [{"type": "thinking"}, {"type": "text", "text": "t"}, {"type": "fallback"}, {"type": "thinking"}]
    echoed = anth._echo_blocks(blocks)
    assert [b["type"] for b in echoed] == ["text", "fallback", "thinking"]


# ---- OpenAI-compatible -----------------------------------------------------------------------
def openai_client(message, finish="stop"):
    seen = {}

    def create(**kw):
        seen.update(kw)
        return NS(model="llama3", choices=[NS(message=message, finish_reason=finish)],
                  usage=NS(prompt_tokens=11, completion_tokens=7))

    return NS(chat=NS(completions=NS(create=create))), seen


def tc(args, id="t1"):
    return NS(id=id, function=NS(name="set_next_weights", arguments=args))


def test_openai_mapping_roundtrip():
    client, seen = openai_client(NS(content=None, refusal=None, tool_calls=[tc('{"reps": 5}')]), "stop")
    p = oai.OpenAICompatibleProvider("llama3", "http://x/v1", client=client)
    r = p.complete("sys", [Message("user", text="hi")], [TOOL], 500)
    assert seen["tools"] == [{"type": "function", "function": {"name": "set_next_weights", "description": "d",
                                                                 "parameters": TOOL.input_schema}}]
    assert r.stop_reason == "tool_use" and r.tool_calls[0].arguments == {"reps": 5}
    assert (r.usage.input_tokens, r.usage.output_tokens) == (11, 7)
    p.complete("sys", [Message("user", text="hi"), r.message, Message("user", tool_results=[ToolResult("t1", "{}")])], [TOOL])
    m = seen["messages"]
    assert m[0] == {"role": "system", "content": "sys"}
    assert m[2]["tool_calls"][0]["function"]["arguments"] == json.dumps({"reps": 5})
    assert m[3] == {"role": "tool", "tool_call_id": "t1", "content": "{}"}


def test_openai_invalid_json_is_retryable_error():
    client, _ = openai_client(NS(content="", refusal=None, tool_calls=[tc('{"reps": 5')]), "tool_calls")
    p = oai.OpenAICompatibleProvider("m", "http://x/v1", client=client)
    with pytest.raises(ProviderError) as e:
        p.complete("s", [Message("user", text="x")], [TOOL])
    assert e.value.retryable and e.value.code == "invalid_tool_arguments"


def test_openai_text_only_and_sdk_error():
    client, _ = openai_client(NS(content="hello", refusal=None, tool_calls=None), "length")
    r = oai.OpenAICompatibleProvider("m", "http://x/v1", client=client).complete("s", [Message("user", text="x")], [])
    assert r.text == "hello" and r.stop_reason == "max_tokens"

    import openai
    def boom(**kw):
        raise openai.APIError("down", NS(headers={}), body=None)
    bad = NS(chat=NS(completions=NS(create=boom)))
    with pytest.raises(ProviderError):
        oai.OpenAICompatibleProvider("m", "http://x/v1", client=bad).complete("s", [Message("user", text="x")], [])

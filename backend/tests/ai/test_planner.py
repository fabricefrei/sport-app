import pytest

from app.ai import planner
from app.ai.planner import ManualModeError, PlannerError, ToolRejected, UserContext
from app.ai.providers.base import ProviderError, ProviderResponse, Usage, Message

from .conftest import FakeProvider, Rec, call

AI = UserContext(user_id=7, ai_mode="ai", data={"goal": "get stronger"})
GOOD = {"exercise": "squat", "weight_kg": 80, "reps": 5, "why": "last week was easy"}


def run(provider, handlers, rec, ctx=AI, **kw):
    return planner.run("next_weights", ctx, "plan please", handlers, rec, provider=provider, **kw)


def test_happy_path():
    seen = []
    p = FakeProvider([[call("set_next_weights", GOOD)], "Done."])
    rec = Rec()
    res = run(p, {"set_next_weights": lambda a: seen.append(a) or {"saved": True}}, rec)
    assert res.text == "Done." and res.rounds == 2
    assert seen[0].weight_kg == 80
    assert res.executions[0].result == {"saved": True}
    # context reached the model, only handled tools were offered
    assert "get stronger" in p.calls[0]["system"]
    # fixed instructions first, the user's data after them (cache boundary for providers that cache)
    assert "get stronger" not in p.calls[0]["system"].stable
    assert p.calls[0]["system"].context.startswith("User context (JSON):")
    assert [t.name for t in p.calls[0]["tools"]] == ["set_next_weights"]


def test_invalid_args_then_success():
    bad = dict(GOOD, weight_kg=-5)
    p = FakeProvider([[call("set_next_weights", bad)], [call("set_next_weights", GOOD, "c2")], "ok"])
    rec = Rec()
    res = run(p, {"set_next_weights": lambda a: {"saved": True}}, rec)
    assert res.text == "ok" and len(res.executions) == 1
    fed_back = p.calls[1]["messages"][-1].tool_results[0]
    assert fed_back.is_error and "weight_kg" in fed_back.content


def test_repeated_invalid_raises():
    bad = dict(GOOD, reps=0)
    p = FakeProvider([[call("set_next_weights", bad, f"c{i}")] for i in range(5)])
    handler_calls = []
    with pytest.raises(PlannerError):
        run(p, {"set_next_weights": lambda a: handler_calls.append(a)}, Rec(), max_invalid_rounds=3)
    assert handler_calls == [] and len(p.calls) == 3


def test_unknown_tool_is_error_result():
    p = FakeProvider([[call("delete_everything", {})], "fine"])
    run(p, {"set_next_weights": lambda a: 1}, Rec())
    assert p.calls[1]["messages"][-1].tool_results[0].is_error


def test_manual_mode_makes_no_call():
    p = FakeProvider(["never"])
    rec = Rec()
    with pytest.raises(ManualModeError):
        run(p, {}, rec, ctx=UserContext(1, "manual"))
    assert p.calls == [] and rec == []


def test_recorder_gets_every_call():
    p = FakeProvider([[call("set_next_weights", GOOD)], "ok"])
    rec = Rec()
    run(p, {"set_next_weights": lambda a: 1}, rec)
    assert len(rec) == 2
    r = rec[0]
    assert (r.provider, r.model, r.purpose, r.user_id, r.input_tokens, r.output_tokens, r.outcome) == (
        "fake", "fake-1", "next_weights", 7, 10, 5, "tool_use")
    assert rec[1].outcome == "ok"


def test_provider_error_recorded_and_raised():
    rec = Rec()
    with pytest.raises(PlannerError):
        run(FakeProvider([ProviderError("boom")]), {}, rec)
    assert rec[0].outcome == "error" and "boom" in rec[0].error


def test_retryable_provider_error_retries():
    e = ProviderError("bad json", retryable=True, code="invalid_tool_arguments")
    p = FakeProvider([e, "ok"])
    rec = Rec()
    assert run(p, {}, rec).text == "ok"
    assert [r.outcome for r in rec] == ["error", "ok"]


def test_refusal_and_truncation_raise():
    for stop in ("refusal", "max_tokens"):
        class P(FakeProvider):
            def complete(self, *a, **k):
                return ProviderResponse("", [], stop, Usage(1, 1), Message("assistant"), "fake-1")
        with pytest.raises(PlannerError):
            run(P([]), {}, Rec())


def test_handler_rejection_goes_back_to_model():
    def h(a):
        raise ToolRejected("too big a jump")
    p = FakeProvider([[call("set_next_weights", GOOD)], "ok"])
    run(p, {"set_next_weights": h}, Rec())
    r = p.calls[1]["messages"][-1].tool_results[0]
    assert r.is_error and "too big" in r.content


def test_max_rounds():
    p = FakeProvider([[call("get_profile", {}, f"c{i}")] for i in range(4)])
    with pytest.raises(PlannerError):
        run(p, {"get_profile": lambda a: {}}, Rec(), max_rounds=3)


def test_cache_tokens_reach_the_recorder():
    resp = ProviderResponse("hi", [], "end_turn", Usage(100, 5, cache_read_tokens=80, cache_write_tokens=15),
                            Message("assistant", "hi"), "fake-1")

    class P(FakeProvider):
        def complete(self, *a, **k):
            return resp

    rec = Rec()
    run(P([]), {"set_next_weights": lambda a: {}}, rec)
    assert (rec[0].input_tokens, rec[0].cache_read_tokens, rec[0].cache_write_tokens) == (100, 80, 15)

"""The model chosen in Settings is the one every coach call uses, and the usage view shows it per call."""
import pytest
from sqlalchemy import select

from app.ai.providers.base import Usage
from app.config import get_settings
from app.services import coach_ai, planning
from tests.ai.conftest import FakeProvider, call
from tests.test_planning import fresh, good, monday, prog, sessions, setup  # noqa: F401


@pytest.fixture
def models(monkeypatch):
    """Record the model each provider is made for; answer with a scripted fake that reports that model."""
    made: list[str] = []
    script: list = []

    def fake_get_provider(kind, model, base_url, key, timeout, retries):
        made.append(model)
        fake = FakeProvider(script)
        fake.model, fake.name = model, "anthropic"
        orig = fake.complete

        def complete(*a, **k):
            r = orig(*a, **k)
            r.model, r.usage = model, Usage(10_000, 4_000, cache_read_tokens=0, cache_write_tokens=8_000)
            return r
        fake.complete = complete
        return fake

    monkeypatch.setattr(coach_ai, "get_provider", fake_get_provider)
    monkeypatch.setattr(get_settings(), "ai_model", "claude-opus-5-5")  # the .env default on the NAS
    monkeypatch.setattr(get_settings().anthropic_api_key, "get_secret_value", lambda: "sk-test")
    return made, script


def test_the_settings_model_wins_over_the_env_default_everywhere(fresh, models, monday):
    made, script = models
    setup(fresh)
    assert fresh.put("/api/ai/settings", json={"provider": "anthropic", "model": "claude-sonnet-5-5"}).json()["model"] == "claude-sonnet-5-5"

    script += [[call("propose_program", prog(good(monday)))], "Done."]
    fresh.post("/api/plan/generate", json={})  # background job
    assert fresh.get("/api/plan/job").json()["status"] == "done"

    script += ["Hi, all good."]
    assert fresh.post("/api/coach/messages", json={"text": "Hello"}).status_code == 200

    from app.db import SessionLocal
    from app.models import Job, PlanWeek, User
    with SessionLocal() as db:  # the worker's automatic planning
        user = db.scalar(select(User))
        db.query(PlanWeek).delete()
        db.query(Job).delete()  # no recent attempt: the worker may plan now
        db.commit()
        script += [[call("propose_program", prog(good(monday)))], "Done."]
        assert planning.auto_plan(db, user) == monday.isoformat()

    assert made and set(made) == {"claude-sonnet-5-5"}

    view = fresh.get("/api/coach/view").json()
    assert view["model"] == "Claude Sonnet 5.5" and view["lastCall"]["model"] == "Claude Sonnet 5.5"
    usage = view["usage"]
    assert usage["models"].startswith("Claude Sonnet 5.5") and "Opus" not in usage["models"]
    first = usage["calls"][0]
    assert first["model"] == "Claude Sonnet 5.5" and first["tokens"] == "10.0k in · 4.0k out"
    # 2k plain × $2 + 8k written × $2 × 1.25 + 4k out × $10, per million
    assert first["cost"] == "$0.06" and "about $" in usage["month"]


def test_without_a_setting_the_env_default_is_used_and_shown(fresh, models, monday):
    made, script = models
    setup(fresh)
    script += ["Hi."]
    fresh.post("/api/coach/messages", json={"text": "Hello"})
    assert made == ["claude-opus-5-5"]
    assert fresh.get("/api/coach/view").json()["usage"]["calls"][0]["model"] == "Claude Opus 5.5"


def test_cost_estimate_per_model():
    from app.models import AiCall
    from app.services.ai_usage import cost
    c = AiCall(provider="anthropic", model="claude-opus-5-5", tokens_in=1_000_000, tokens_out=0,
               cache_read_tokens=0, cache_write_tokens=0)
    assert cost(c) == 4.0
    c.model = "claude-sonnet-5-5"
    assert cost(c) == 2.0
    assert cost(AiCall(provider="openai_compatible", model="qwen3:14b", tokens_in=5, tokens_out=5)) is None

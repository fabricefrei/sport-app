"""AI features against a fake provider (no network): check-ins, coach chat, provider test, next weights."""
import pytest
from sqlalchemy import func, select

from app.ai.providers.base import ProviderError
from app.ai.planner import ToolRejected
from app.services import coach_ai
from tests.ai.conftest import FakeProvider, call
from tests.test_read_endpoints import demo  # noqa: F401  (fixture)


@pytest.fixture
def use(monkeypatch):
    """use(steps) installs a fake provider and returns it."""
    def _use(steps):
        fake = FakeProvider(steps)
        monkeypatch.setattr(coach_ai, "make_provider", lambda db, user, timeout: fake)
        return fake
    return _use


@pytest.fixture
def no_provider(monkeypatch):
    def boom(*a, **k):
        raise AssertionError("a provider was built")
    monkeypatch.setattr(coach_ai, "make_provider", boom)


def ex(slug, sets, reps, weight, why="ok"):
    return {"exercise": slug, "sets": sets, "reps": reps, "weight_kg": weight, "why": why}


def adjust(weight=75, **kw):
    return {"option": "weak", "title": "Lighter full body", "why": "You felt weak.", "changes": ["Squat 3 x 6 at 75 kg"],
            "exercises": [ex("squat", 3, 6, weight), ex("rdl", 2, 8, 70)], **kw}


def calls(**where):
    from app.db import SessionLocal
    from app.models import AiCall
    with SessionLocal() as db:
        return list(db.scalars(select(AiCall).where(*[getattr(AiCall, k) == v for k, v in where.items()])))


def count(model):
    from app.db import SessionLocal
    with SessionLocal() as db:
        return db.scalar(select(func.count()).select_from(model))


def squat_weight(c):
    return next(e for e in c.get("/api/sessions/gym-full").json()["exercises"] if e["id"] == "squat")["weight"]


# ---- caps ----------------------------------------------------------------------------------
@pytest.mark.parametrize("last,new", [(100, 111), (80, 89), (50, 61), (100, 49), (0, 40)])
def test_cap_rejects_extreme_jumps(last, new):
    with pytest.raises(ToolRejected):
        coach_ai.check_weight_jump(last, new)


@pytest.mark.parametrize("last,new", [(100, 110), (80, 88), (20, 22.5), (100, 100), (100, 60), (0, 10)])
def test_cap_allows_normal_steps(last, new):
    coach_ai.check_weight_jump(last, new)


# ---- check-in --------------------------------------------------------------------------------
def test_checkin_saves_the_adjusted_session_and_can_be_undone(demo, use):
    fake = use([[call("adjust_today", adjust())], "Lighter today."])
    before = len(calls())
    r = demo.post("/api/checkins", json={"option": "weak", "note": "slept badly"})
    assert r.status_code == 200, r.text
    assert r.json() == {"title": "Lighter full body", "changes": ["Squat 3 x 6 at 75 kg"], "why": "You felt weak."}
    session = demo.get("/api/sessions/gym-full").json()
    assert [e["id"] for e in session["exercises"]] == ["squat", "rdl"] and squat_weight(demo) == 75
    assert [t.name for t in fake.calls[0]["tools"]] == ["adjust_today"]
    rows = calls(purpose="checkin")
    assert len(calls()) - before == 2 and rows[-1].provider == "fake" and rows[-1].outcome == "ok"
    # a second answer starts again from the original plan, and undo restores it
    use([[call("adjust_today", adjust(80))], "ok"])
    assert demo.post("/api/checkins", json={"option": "strong"}).status_code == 200
    assert demo.delete("/api/checkins/today").status_code == 204
    assert squat_weight(demo) == 82.5 and len(demo.get("/api/sessions/gym-full").json()["exercises"]) > 2


def test_checkin_invalid_output_is_retried_then_succeeds(demo, use):
    fake = use([[call("adjust_today", adjust(weight=140))], [call("adjust_today", adjust(75), "c2")], "Done."])
    assert demo.post("/api/checkins", json={"option": "weak"}).status_code == 200
    first_feedback = fake.calls[1]["messages"][-1].tool_results[0]
    assert first_feedback.is_error and "jump" in first_feedback.content and squat_weight(demo) == 75


def test_checkin_keeps_failing_gives_a_clear_error_and_saves_nothing(demo, use):
    use([[call("adjust_today", adjust(weight=140), f"c{i}")] for i in range(5)])
    r = demo.post("/api/checkins", json={"option": "weak"})
    assert r.status_code == 502 and "nothing was saved" in r.json()["detail"]
    assert squat_weight(demo) == 82.5 and count(__import__("app.models", fromlist=["Checkin"]).Checkin) == 0


def test_checkin_without_adjustment_changes_nothing(demo, use):
    use(["I think you are fine."])
    assert demo.post("/api/checkins", json={"option": "weak"}).status_code == 502
    assert squat_weight(demo) == 82.5


def test_checkin_rejects_unknown_option(demo, no_provider):
    assert demo.post("/api/checkins", json={"option": "tired"}).status_code == 422


# ---- manual mode -----------------------------------------------------------------------------
def test_manual_mode_makes_no_provider_call(demo, no_provider):
    assert demo.put("/api/ai/settings", json={"mode": "manual"}).json()["mode"] == "manual"
    before = len(calls())
    r = demo.post("/api/checkins", json={"option": "weak"})
    assert r.status_code == 409 and "manual" in r.json()["detail"]
    assert demo.post("/api/coach/messages", json={"text": "hi"}).status_code == 409
    assert demo.post("/api/ai/providers/test").json()["ok"] is False
    demo.post("/api/sessions/gym-full/sets", json={"exercise": "squat", "set": 1, "weight": 80, "reps": 5})
    r = demo.post("/api/sessions/gym-full/finish", json={})
    assert r.status_code == 200 and r.json()["coachNote"] == ""
    assert len(calls()) == before


def test_ai_settings_roundtrip_and_validation(demo):
    r = demo.put("/api/ai/settings", json={"provider": "openai_compatible", "model": "qwen3:14b",
                                           "baseUrl": "http://gpu.ts.net:11434/v1"})
    assert r.json() == {"mode": "ai", "provider": "openai_compatible", "model": "qwen3:14b",
                        "baseUrl": "http://gpu.ts.net:11434/v1"}
    assert demo.get("/api/ai/settings").json() == r.json()
    assert demo.put("/api/ai/settings", json={"provider": "other"}).status_code == 422
    assert demo.put("/api/ai/settings", json={"baseUrl": "gpu"}).status_code == 422
    assert "apiKey" not in r.json() and "key" not in " ".join(r.json())


# ---- coach chat ------------------------------------------------------------------------------
def test_coach_message_is_stored_with_the_reply(demo, use):
    use(["Squat went up because all sets were solid."])
    r = demo.post("/api/coach/messages", json={"text": "Why this weight?"})
    assert r.status_code == 200 and r.json() == {"from": "claude", "text": "Squat went up because all sets were solid."}
    from app.db import SessionLocal
    from app.models import CoachMessage
    with SessionLocal() as db:
        rows = list(db.scalars(select(CoachMessage).order_by(CoachMessage.id.desc()).limit(2)))[::-1]
    assert [(m.role, m.text) for m in rows] == [("user", "Why this weight?"), ("coach", r.json()["text"])]
    assert len(calls(purpose="coach_chat")) == 1


def test_coach_can_read_tools(demo, use):
    fake = use([[call("get_profile", {}), call("get_recent_training", {"days": 7}, "c2"), call("get_week_plan", {}, "c3")], "Looks fine."])
    assert demo.post("/api/coach/messages", json={"text": "How am I doing?"}).status_code == 200
    results = [r.content for r in fake.calls[1]["messages"][-1].tool_results]
    assert not any(r.is_error for r in fake.calls[1]["messages"][-1].tool_results)
    assert "goal" in results[0] and "Alex" not in results[0]


def test_profile_proposal_is_not_saved_until_confirmed(demo, use):
    goal_before = demo.get("/api/profile").json()["statement"]
    use([[call("update_profile", {"goal": "Ride the Alps in July", "confirm": False})],
         [call("update_profile", {"goal": "Ride the Alps in July", "confirm": True}, "c2")],  # self-confirm, same turn
         "Please check this."])
    r = demo.post("/api/coach/messages", json={"text": "My goal is to ride the Alps in July"})
    assert r.status_code == 200
    assert r.json()["proposal"]["items"] == [{"label": "Goal", "value": "Ride the Alps in July"}]
    assert demo.get("/api/profile").json()["statement"] == goal_before
    r = demo.post("/api/coach/proposal/confirm")
    assert r.status_code == 200 and r.json()["ok"] is True
    assert demo.get("/api/profile").json()["statement"] == "Ride the Alps in July"


def test_declined_proposal_changes_nothing(demo, use):
    goal_before = demo.get("/api/profile").json()["statement"]
    use([[call("update_profile", {"goal": "Marathon", "confirm": False})], "Check this."])
    demo.post("/api/coach/messages", json={"text": "I want to run a marathon"})
    assert demo.post("/api/coach/proposal/decline").status_code == 200
    assert demo.get("/api/profile").json()["statement"] == goal_before


def test_own_activity_from_chat_is_a_pending_proposal(demo, use):
    n = len(demo.get("/api/profile").json()["ownActivities"])
    use([[call("add_own_activity", {"title": "Volleyball", "schedule": "weekly", "weekday": "tue", "minutes": 90,
                                    "intensity": "hard", "loads": ["legs"], "confirm": False})], "Check this."])
    r = demo.post("/api/coach/messages", json={"text": "I play volleyball Tuesdays"})
    assert r.json()["proposal"]["title"] == "Your activity, if you apply"
    assert len(demo.get("/api/profile").json()["ownActivities"]) == n
    assert demo.post("/api/coach/proposal/confirm").status_code == 200
    assert len(demo.get("/api/profile").json()["ownActivities"]) == n + 1


# ---- provider test ---------------------------------------------------------------------------
def test_provider_test_ok_and_failure(demo, use):
    use(["ok"])
    r = demo.post("/api/ai/providers/test").json()
    assert r["ok"] is True and "answered in" in r["message"]
    use([ProviderError("Anthropic request failed: bad key sk-ant-api03-SECRETSECRET123", code="AuthenticationError")])
    r = demo.post("/api/ai/providers/test").json()
    assert r["ok"] is False and "SECRET" not in r["message"] and "Traceback" not in r["message"]
    rows = calls(purpose="provider_test")
    assert [x.outcome for x in rows][-2:] == ["ok", "error"]


def test_provider_test_without_key_says_so_and_is_recorded(demo, monkeypatch):
    from app.config import get_settings
    monkeypatch.setenv("ANTHROPIC_API_KEY", "")
    get_settings.cache_clear()
    try:
        r = demo.post("/api/ai/providers/test").json()
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()
    assert r["ok"] is False and "ANTHROPIC_API_KEY" in r["message"]
    assert calls(purpose="provider_test")[-1].outcome == "error"


# ---- next weights after finishing -------------------------------------------------------------
def finish_with_sets(c):
    for i, (w, reps) in enumerate([(80, 6), (80, 6), (80, 5)], 1):
        c.post("/api/sessions/gym-full/sets", json={"exercise": "squat", "set": i, "weight": w, "reps": reps})
    return c.post("/api/sessions/gym-full/finish", json={"durationSeconds": 3000})


def add_upcoming_squat_session():
    import datetime as dt
    from app.db import SessionLocal
    from app.models import PlannedSession, User
    from app.services import clock
    with SessionLocal() as db:
        user = db.scalar(select(User).order_by(User.id))
        db.add(PlannedSession(user_id=user.id, slug="gym-next", date=clock.today() + dt.timedelta(days=3), kind="strength",
                              title="Full body C", minutes=50, content={"exercises": [
                                  {"id": "squat", "sets": 4, "reps": 6, "weight": 82.5, "why": "plan"}]}))
        db.commit()


def next_target():
    from app.db import SessionLocal
    from app.models import PlannedSession
    with SessionLocal() as db:
        return db.scalar(select(PlannedSession).where(PlannedSession.slug == "gym-next")).content["exercises"][0]


def test_finish_writes_coach_note_and_sets_next_weight_within_the_cap(demo, use):
    assert demo.put("/api/accounts/me", json={"coachNote": True}).json()["user"]["coachNote"] is True
    use([[call("set_next_weights", {"exercise": "squat", "weight_kg": 130, "reps": 6, "why": "big"})],
         [call("set_next_weights", {"exercise": "squat", "weight_kg": 85, "reps": 6, "why": "All sets solid."}, "c2")],
         "Solid session. Squat goes up a little."])
    add_upcoming_squat_session()
    r = finish_with_sets(demo)
    assert next_target()["weight"] == 85 and next_target()["why"] == "All sets solid."  # 130 kg was refused
    assert r.status_code == 200  # the note is written after the response (background task)
    assert len(calls(purpose="weights")) == 3
    assert demo.get("/api/sessions/gym-full/result").json()["coachNote"].startswith("Solid")


def test_without_the_coach_note_the_weights_are_set_and_no_text_is_asked_for(demo, use):
    """The default: no note, and no extra call once every exercise has its weight."""
    assert demo.get("/api/auth/me").json()["user"]["coachNote"] is False
    fake = use([[call("set_next_weights", {"exercise": "squat", "weight_kg": 85, "reps": 6, "why": "All sets solid."})],
                "Must not be asked for."])
    add_upcoming_squat_session()
    assert finish_with_sets(demo).status_code == 200
    assert next_target()["weight"] == 85
    assert len(calls(purpose="weights")) == 1 and "write no text" in fake.calls[0]["messages"][0].text
    assert demo.get("/api/sessions/gym-full/result").json()["coachNote"] == ""


def test_finish_still_works_when_the_ai_fails(demo, use):
    use([ProviderError("down", code="APIConnectionError")])
    r = finish_with_sets(demo)
    assert r.status_code == 200 and r.json()["coachNote"] == "" and r.json()["highlights"]
    assert calls(purpose="weights")[-1].outcome == "error"


def test_finish_when_no_key_is_set_still_works(demo, monkeypatch):
    from app.config import get_settings
    monkeypatch.setenv("ANTHROPIC_API_KEY", "")
    get_settings.cache_clear()
    try:
        r = finish_with_sets(demo)
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()
    assert r.status_code == 200 and r.json()["coachNote"] == ""


# ---- privacy ---------------------------------------------------------------------------------
def test_context_sent_to_the_provider_has_no_name_or_username(client, make_user, use, monkeypatch):
    from app.db import SessionLocal
    from app.models import User
    from tests.fixtures.training_week import fill_week, pin_today

    pin_today(monkeypatch)
    user, pw = make_user("zorbax9", "pw-secret-1", "Quentin Zorbax")
    with SessionLocal() as db:
        fill_week(db, db.scalar(select(User).where(User.username == user)))
    client.post("/api/auth/login", json={"username": user, "password": pw})
    fake = use([[call("adjust_today", adjust())], "ok", "Fine.", "ok"])
    assert client.post("/api/checkins", json={"option": "weak"}).status_code == 200
    assert client.post("/api/coach/messages", json={"text": "hello"}).status_code == 200
    for c in fake.calls:
        blob = (c["system"] + " ".join(m.text for m in c["messages"])).lower()
        assert "zorbax" not in blob and "quentin" not in blob
    assert "zorbax" not in " ".join(r.sent_summary for r in calls()).lower()

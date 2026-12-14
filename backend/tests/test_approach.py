"""Before any plan the coach says what it understood and suggests a weekly structure with reasons; the user corrects
it in the chat or applies it, and only then is the week planned, along that structure (fake provider)."""
import datetime as dt

from sqlalchemy import select

from app.services import clock, planning
from tests.ai.conftest import call
from tests.test_planning import fresh, good, monday, prog, sessions, setup, use  # noqa: F401


def approach(mobility=3, **extra):
    return {"summary": "Endurance first, strength kept twice a week, and short daily-ish hip work.",
            "understood": ["Health and VO2max first", "Keep strength, work on core, neck and legs", "Hip mobility"],
            "week": [{"kind": "strength", "per_week": 2, "minutes": "45-60 min", "detail": "Full body + core and neck",
                      "why": "Twice a week keeps strength and builds the weak spots."},
                     {"kind": "endurance", "per_week": 3, "minutes": "45-120 min", "detail": "1 VO2max, 2 easy rides",
                      "why": "One hard session raises VO2max, easy rides build the base."},
                     {"kind": "mobility", "per_week": mobility, "minutes": "10-15 min", "detail": "Hips and hamstrings",
                      "why": "Mobility needs frequent short sessions."},
                     {"kind": "rest", "per_week": 2, "detail": "A short stretch is fine", "why": "You asked for two."}],
            "questions": ["Which day suits the long ride?"], "focus_groups": ["Core", "Neck", "Hamstrings"]} | extra


def test_the_coach_suggests_an_approach_first_and_plans_nothing(fresh, use):
    setup(fresh)
    fake = use([[call("propose_approach", approach())], "This text is never asked for."])
    r = fresh.post("/api/coach/approach")
    assert r.status_code == 200, r.text
    card = r.json()["approach"]
    assert card["week"][0] == {"kind": "strength", "label": "Strength", "times": "2× a week", "minutes": "45-60 min",
                               "detail": "Full body + core and neck",
                               "why": "Twice a week keeps strength and builds the weak spots."}
    assert card["week"][3]["times"] == "2 days a week" and card["questions"] and card["agreedOn"] == ""
    assert len(fake.calls) == 1  # the card is the answer: no extra round just to hear "done"
    assert [t.name for t in fake.calls[0]["tools"]] == ["propose_approach"]
    system = fake.calls[0]["system"]
    assert "ACSM" in system.stable and "WHO" in system.stable  # the curated guidelines go with it
    assert "exercise_library" not in fake.calls[0]["messages"][-1].text  # small request: no library
    assert sessions(fresh) == [] and fresh.get("/api/profile").json()["approach"] is None
    chat = fresh.get("/api/coach/messages").json()
    assert chat[-2]["from"] == "you" and chat[-1]["approach"]["summary"] == card["summary"]


def test_applying_it_saves_the_approach_and_plans_the_week_along_it(fresh, use, monday):
    setup(fresh)
    use([[call("propose_approach", approach())]])
    fresh.post("/api/coach/approach")
    fake = use([[call("propose_program", prog(good(monday)))]])
    r = fresh.post("/api/coach/proposal/confirm").json()
    assert r["ok"] and "writing your program" in r["message"] and r["job"]["status"] == "running"
    assert fresh.get("/api/plan/job").json()["status"] == "done" and len(sessions(fresh)) == 5
    assert len(fake.calls) == 1
    context = fake.calls[0]["system"].context
    assert '"approach"' in context and "Hips and hamstrings" in context and "Twice a week keeps" not in context
    p = fresh.get("/api/profile").json()
    assert p["approach"]["week"][2]["times"] == "3× a week" and p["approach"]["agreedOn"]
    assert [i["label"] for i in p["parsed"]][0] == "Health and VO2max first"
    assert "Hips and hamstrings" in str(fresh.get("/api/coach/view").json())  # What the coach sees shows it
    assert "approach" not in str(fresh.get("/api/coach/messages").json()[-1])  # applied: no card any more


def test_saying_no_keeps_nothing_and_a_new_goal_drops_the_old_approach(fresh, use, monday):
    setup(fresh)
    use([[call("propose_approach", approach())]])
    fresh.post("/api/coach/approach")
    assert fresh.post("/api/coach/proposal/decline").json()["ok"]
    assert fresh.get("/api/profile").json()["approach"] is None and sessions(fresh) == []
    use([[call("propose_approach", approach())]])
    fresh.post("/api/coach/approach")
    use([[call("propose_program", prog(good(monday)))]])
    fresh.post("/api/coach/proposal/confirm")
    assert fresh.get("/api/profile").json()["approach"]
    fresh.put("/api/profile", json={"statement": "Just run a marathon."})
    assert fresh.get("/api/profile").json()["approach"] is None


def test_corrections_go_through_the_chat_and_agreeing_there_plans_too(fresh, use, monday):
    setup(fresh)
    use([[call("propose_approach", approach(mobility=1))]])
    fresh.post("/api/coach/approach")
    use([[call("propose_approach", approach(mobility=5))], "Five short hip sessions then. Apply it if it fits."])
    r = fresh.post("/api/coach/messages", json={"text": "One mobility session is too little, I need more."}).json()
    assert r["approach"]["week"][2]["times"] == "5× a week" and "job" not in r
    fake = use([[call("propose_approach", approach(mobility=5) | {"confirm": True})], "Saved, planning now.",
                [call("propose_program", prog(good(monday)))]])
    r = fresh.post("/api/coach/messages", json={"text": "Yes, perfect."}).json()
    assert r["job"]["status"] == "running" and "approach" not in r
    assert fresh.get("/api/profile").json()["approach"]["week"][2]["times"] == "5× a week"
    assert len(sessions(fresh)) == 5 and len(fake.calls) == 3
    assert "ACSM" in fake.calls[0]["system"].stable  # the chat knows the guidelines too


def test_the_worker_waits_while_a_suggestion_is_unanswered(fresh, use, monday):
    from app.db import SessionLocal
    from app.models import User

    setup(fresh)
    use([[call("propose_approach", approach())]])
    fresh.post("/api/coach/approach")
    with SessionLocal() as db:
        user = db.scalar(select(User))
        fake = use([[call("propose_program", prog(good(monday)))]])
        assert planning.auto_plan(db, user, clock.at(monday, 12)) is None and fake.calls == []


def test_a_suggestion_needs_setup_and_the_coach(fresh, use):
    assert fresh.post("/api/coach/approach").status_code == 502  # no goal or days yet
    setup(fresh)
    use(["I would suggest more stretching."])  # text but no card
    assert fresh.post("/api/coach/approach").status_code == 502
    assert fresh.get("/api/coach/messages").json() == []


def test_planning_on_a_sunday_after_agreeing_plans_the_coming_week(fresh, use, monday, monkeypatch):
    setup(fresh)
    use([[call("propose_approach", approach())]])
    fresh.post("/api/coach/approach")
    sunday = monday + dt.timedelta(days=6)
    monkeypatch.setattr(clock, "today", lambda: sunday)
    nxt = monday + dt.timedelta(weeks=1)
    use([[call("propose_program", prog(good(nxt)))]])
    assert fresh.post("/api/coach/proposal/confirm").json()["job"]["weekStart"] == nxt.isoformat()

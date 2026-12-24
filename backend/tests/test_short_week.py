"""A week with less time than planned: the work of the lost days moves to the days that remain, and what has no place
is named (services/short_week.py; fake provider, no network)."""
import datetime as dt
import json

import pytest

from tests.ai.conftest import call
from tests.test_planning import STRETCH, ex, fresh, good, gym, monday, prog, run, sessions, setup, use, week  # noqa: F401
from tests.test_training_rules import ride
from tests.test_user_wishes import every_day, plan_of, with_limits

UPPER = [ex("bench-press"), ex("pull-ups")]
LEGS = [ex("barbell-squat", 3, 6), ex("romanian-dead-lift", 3, 8)]


def day(monday, i):
    return (monday + dt.timedelta(days=i)).isoformat()


def plan(fresh, use, wanted):
    use([[call("propose_program", prog(wanted))]])
    fresh.post("/api/plan/generate", json={})
    assert fresh.get("/api/plan/job").json()["status"] == "done"


def only(change, monday, *days, **extra):
    """The change with only these weekdays (0 = Monday) listed."""
    keep = {day(monday, i) for i in days}
    return change | {"confirm": False, "days": [d for d in change["days"] if d["date"] in keep]} | extra


def chat(fresh, use, *changes, text="I have less time this week"):
    """The coach sends these changes one after the other. Returns (reply, what the app answered to each)."""
    fake = use([[call("propose_week_plan", c, f"c{i}")] for i, c in enumerate(changes)] + ["Your week, rebuilt."])
    reply = fresh.post("/api/coach/messages", json={"text": text}).json()
    return reply, [c["messages"][-1].tool_results[0] for c in fake.calls[1:]]


# ---- the coach's change --------------------------------------------------------------------------------
def test_a_deleted_gym_day_goes_back_to_the_coach_until_its_muscles_have_a_place(fresh, use, monday):
    setup(fresh)
    plan(fresh, use, week(monday, mon=[gym("Upper body", UPPER)], tue=[run()], thu=[gym("Legs", LEGS)], sat=[run(60)]))
    deleted = only(week(monday), monday, 3)
    merged = only(week(monday, mon=[gym("Full body", [ex("barbell-squat", 2, 6), ex("romanian-dead-lift", 2, 8),
                                                      ex("bench-press", 2), ex("pull-ups", 2)])]), monday, 0, 3)
    reply, said = chat(fresh, use, deleted, merged, text="I can't train on Thursday")
    assert said[0].is_error and "'Legs' (Thu)" in said[0].content and "Quads" in said[0].content and "left_out" in said[0].content
    assert not said[1].is_error
    assert [c["day"][:3] for c in reply["changes"]] == ["Mon", "Thu"] and reply["leftOut"] == []
    assert reply["load"] == "Gym sets 12 → 8"
    assert fresh.post("/api/coach/proposal/confirm").json()["ok"]
    assert plan_of(fresh)["mon"] == [("strength", "Full body")] and plan_of(fresh)["thu"] == []
    assert plan_of(fresh, 1)["thu"] == [("strength", "Legs")]  # next week follows the program again


def test_the_key_session_moves_or_is_named(fresh, use, monday):
    setup(fresh)
    plan(fresh, use, week(monday, mon=[gym()], tue=[run()], thu=[gym("Full body B")], sat=[ride(60)]))
    easy_only = only(week(monday), monday, 1)
    instead = only(week(monday, sat=[run()]), monday, 1, 5, left_out=[
        {"workout": "Long Z2 ride", "why": "The intervals do more for your VO2max."}, {"workout": "Made up", "why": "x"}])
    unnamed = only(week(monday, sat=[run()]), monday, 1, 5)
    reply, said = chat(fresh, use, easy_only, unnamed, instead)
    assert "1 hard endurance session(s) fewer than planned: 'VO2max intervals' (Tue)" in said[0].content
    assert "1 easy endurance session(s) fewer than planned: 'Long Z2 ride' (Sat)" in said[1].content
    assert reply["leftOut"] == [{"workout": "Long Z2 ride", "why": "The intervals do more for your VO2max."}]


def test_moving_or_shortening_needs_no_reason(fresh, use, monday):
    setup(fresh)
    plan(fresh, use, good(monday))
    reply, said = chat(fresh, use, only(week(monday, tue=[], thu=[gym("Full body B", [
        ex("romanian-dead-lift", 1), ex("pull-ups", 1), ex("side-plank", 1, hold=30)], minutes=25)], sat=[run(60)],
        mon=[gym(), run()]), monday, 0, 1, 3) | {"limits": {"day_rules": [
            {"date": day(monday, 0), "allow": "train", "why": "Monday I have all evening"}]}})
    assert not said[0].is_error, said[0].content
    # the same workout, only shorter: the card says so
    assert {"day": f"Thu {(monday + dt.timedelta(days=3)).day}", "from": "Full body B, 55 min",
            "to": "Full body B, 25 min"} in reply["changes"]
    assert reply["leftOut"] == []


def test_a_day_offered_for_this_week_only_and_its_time(fresh, use, monday):
    setup(fresh)  # Mon, Tue, Thu, Sat
    plan(fresh, use, good(monday))
    moved = only(week(monday, wed=[run()]), monday, 1, 2)
    offer = {"day_rules": [{"date": day(monday, 2), "allow": "train", "why": "Wednesday works instead"}]}
    short = {"day_rules": [{"date": day(monday, 2), "allow": "train", "max_minutes": 30, "why": "only 30 min on Wednesday"}]}
    _, said = chat(fresh, use, moved, moved | {"limits": short}, moved | {"limits": offer})
    assert "is not a training day" in said[0].content and "day_rule 'train'" in said[0].content
    assert "45 min planned but the user has only 30 min that day" in said[1].content
    assert not said[2].is_error
    assert fresh.post("/api/coach/proposal/confirm").json()["ok"]
    assert plan_of(fresh)["wed"] == [("endurance", "VO2max intervals")] and plan_of(fresh)["tue"] == []


def test_the_coach_reads_what_was_missed_and_every_step(fresh, use, monday, monkeypatch):
    from app.services import clock
    setup(fresh)
    plan(fresh, use, good(monday))
    monkeypatch.setattr(clock, "today", lambda: monday + dt.timedelta(days=2))
    fake = use([[call("get_week_plan", {})], "You missed two."])
    fresh.post("/api/coach/messages", json={"text": "What did I miss?"})
    got = json.loads(fake.calls[1]["messages"][-1].tool_results[0].content)["sessions"]
    assert [s["status"] for s in got][:3] == ["missed", "missed", "planned"]
    assert got[1]["steps"][1] == {"kind": "work", "label": "4 x 4 min hard", "zone": 5, "minutes": 16, "target": ""}
    plank = got[0]["exercises"][2]
    assert plank["hold_seconds"] == 40 and "weight_kg" not in plank


# ---- a program week with days off, without an AI call -------------------------------------------------------
def made_on(date):
    """The program counts as made on this day. The database stamps it with the real day, while the tests pretend that
    today is Monday; days before a program was made take nothing, so from Thursday on a lost Wednesday was ignored."""
    from sqlalchemy import update

    from app.db import SessionLocal
    from app.models import Program
    from app.services import clock

    with SessionLocal() as db:
        db.execute(update(Program).values(created_at=clock.at(date, 12)))
        db.commit()


def off(monday, *days, allow="nothing"):
    return {"day_rules": [{"date": day(monday, i), "allow": allow, "why": "trip"} for i in days]}


def test_a_lost_workout_moves_to_a_free_day_and_stays_there_when_refilled(fresh, use, monday, monkeypatch):
    from app.services import clock
    every_day(fresh)
    wanted = week(monday, mon=[gym("Upper body", UPPER)], tue=[ride(60)], wed=[gym("Legs", LEGS)], thu=[ride(60)], sat=[STRETCH])
    plan(fresh, use, with_limits(wanted, **off(monday, 2)))
    made_on(monday)
    got = plan_of(fresh)
    assert got["wed"] == [] and got["fri"] == [("strength", "Legs")]
    legs = next(s for s in sessions(fresh) if s["title"] == "Legs")
    assert fresh.get(f"/api/sessions/{legs['id']}").json()["exercises"][0]["sets"] == 3
    monkeypatch.setattr(clock, "today", lambda: monday + dt.timedelta(days=3))
    fresh.post("/api/plan/generate", json={})  # filled again after the day off
    assert plan_of(fresh) == got
    assert plan_of(fresh, 1)["wed"] == [("strength", "Legs")] and plan_of(fresh, 1)["fri"] == []


@pytest.mark.parametrize("by", ["editor", "coach"])
def test_changing_the_program_after_the_day_off_keeps_the_moved_workout(fresh, use, monday, monkeypatch, by):
    from app.services import clock
    every_day(fresh)
    wanted = week(monday, mon=[gym("Upper body", UPPER)], tue=[ride(60)], wed=[gym("Legs", LEGS)], thu=[ride(60)], sat=[STRETCH])
    plan(fresh, use, with_limits(wanted, **off(monday, 2)))
    made_on(monday)
    before = plan_of(fresh)
    assert before["fri"] == [("strength", "Legs")]
    monkeypatch.setattr(clock, "today", lambda: monday + dt.timedelta(days=3))
    for _ in range(2):  # a change of the changed program too
        if by == "editor":
            draft = fresh.get("/api/program/draft").json()["program"]
            r = fresh.put("/api/program", json={k: draft[k] for k in ("name", "weeks", "goals", "workouts")})
            assert r.status_code == 200, r.text
        else:  # the coach only hears of days off still to come, so its program does not name Wednesday
            use([[call("propose_program", prog(wanted, confirm=False))], "Here."])
            fresh.post("/api/coach/messages", json={"text": "Write it again"})
            assert fresh.post("/api/coach/proposal/confirm", json={"apply": True}).json()["ok"]
        assert plan_of(fresh) == before
    assert plan_of(fresh, 1)["wed"] == [("strength", "Legs")] and plan_of(fresh, 1)["fri"] == []


def test_without_a_free_day_the_essentials_stay(fresh, use, monday):
    """Only Monday and Tuesday remain: the hard session replaces the easy ride, the legs join the gym session."""
    setup(fresh, days=("Mon", "Tue", "Thu", "Sat"))
    wanted = week(monday, mon=[gym("Upper body", UPPER, minutes=40)], tue=[ride(50)], thu=[gym("Legs", LEGS)], sat=[run(50)])
    plan(fresh, use, with_limits(wanted, **off(monday, 3, 5)))
    got = plan_of(fresh)
    assert got["mon"] == [("strength", "Upper body")] and got["tue"] == [("endurance", "VO2max intervals")]
    assert not got["thu"] and not got["sat"] and not got["wed"]
    mine = next(s for s in sessions(fresh) if s["title"] == "Upper body")
    detail = fresh.get(f"/api/sessions/{mine['id']}").json()
    sets = {x["id"]: x["sets"] for x in detail["exercises"]}
    assert sets["bench-press"] == 3 and sets["barbell-squat"] == 2 and mine["minutes"] <= 60


def test_a_rest_day_is_kept_and_a_full_week_off_stays_empty(fresh, use, monday):
    every_day(fresh)
    full = week(monday, mon=[gym()], tue=[ride(60)], wed=[run()], thu=[gym("Full body B")], fri=[ride(60)], sat=[ride(90)])
    plan(fresh, use, with_limits(full, rest_days_per_week=1, **off(monday, 5)))
    got = plan_of(fresh)
    assert got["sat"] == [] and got["sun"] == [("endurance", "Long Z2 ride")]  # Saturday is the rest day now
    plan_all_off = with_limits(full, **off(monday, *range(7)))
    use([[call("propose_program", prog(plan_all_off, confirm=False))], "Here."])
    fresh.post("/api/coach/messages", json={"text": "I am away all week"})
    assert fresh.post("/api/coach/proposal/confirm", json={"apply": True}).json()["ok"]
    assert sessions(fresh) == []

"""A session done on another day than planned stands on the day it was done, and a program that is changed leaves what
was done and the weeks changed for once alone (second app test, 2026-12-23)."""
import datetime as dt
import json

import pytest
from sqlalchemy import select

from app.services import clock
from tests.ai.conftest import call
from tests.test_planning import ex, fresh, gym, monday, prog, run, sessions, setup, use, week  # noqa: F401
from tests.test_short_week import LEGS, UPPER, chat, day, only, plan
from tests.test_user_wishes import plan_of

EASY = {"kind": "endurance", "sport": "run", "title": "Easy run", "minutes": 40, "summary": "",
        "steps": [{"kind": "work", "zone": 2, "minutes": 40}]}


def at(monkeypatch, day, hour=12):
    """It is noon on this day, for today() and now()."""
    now = clock.at(day, hour)
    monkeypatch.setattr(clock, "now", lambda: now)
    monkeypatch.setattr(clock, "today", lambda: day)


@pytest.fixture
def planned(fresh, use, monday, monkeypatch):
    """Legs on Tuesday, an easy run on Thursday, the upper body on Saturday; it is Monday noon."""
    at(monkeypatch, monday)
    setup(fresh)
    plan(fresh, use, week(monday, tue=[gym("Legs", LEGS)], thu=[EASY], sat=[gym("Upper body", UPPER)]))
    return fresh


def find(c, title, offset=0):
    return next(s for s in sessions(c, offset) if s["title"] == title)


def finish(c, title, sets=True, **body):
    s = find(c, title)
    if sets:
        first = c.get(f"/api/sessions/{s['id']}").json()["exercises"][0]
        c.post(f"/api/sessions/{s['id']}/sets", json={"exercise": first["id"], "set": 1, "weight": 40, "reps": 8})
    assert c.post(f"/api/sessions/{s['id']}/finish", json={"durationSeconds": 3000, **body}).status_code == 200
    return s


def editor(c, **change):
    """The program as the editor saves it back."""
    p = c.get("/api/program/draft").json()["program"]
    body = {"name": p["name"], "weeks": p["weeks"], "goals": p["goals"], "workouts": [
        {k: w[k] for k in ("day", "kind", "title", "minutes", "sport")} | (
            {"steps": w["steps"]} if w["kind"] == "endurance" else
            {"exercises": [{k: x[k] for k in ("id", "sets", "reps", "seconds")} for x in w["exercises"]]})
        for w in p["workouts"]]}
    r = c.put("/api/program", json=body | change)
    assert r.status_code == 200, r.text
    return r.json()["program"]


# ---- the day it was done -------------------------------------------------------------------------------
def test_saturdays_session_done_on_monday_stands_on_monday(planned, use, monday):
    s = finish(planned, "Upper body")
    got = plan_of(planned)
    assert got["mon"] == [("strength", "Upper body")] and got["sat"] == []
    assert planned.get("/api/plan/week").json()["count"] == {"done": 1, "total": 3}
    assert "moved from Saturday" in planned.get(f"/api/sessions/{s['id']}").json()["day"]
    # the coach reads that it was done early, so it does not take it for a mistake
    fake = use([[call("get_week_plan", {})], "Well done."])
    planned.post("/api/coach/messages", json={"text": "How is my week?"})
    done = next(x for x in json.loads(fake.calls[1]["messages"][-1].tool_results[0].content)["sessions"] if x["status"] == "done")
    assert (done["date"], done["planned_for"]) == (day(monday, 0), day(monday, 5))


def test_a_missed_session_done_later_stands_on_the_later_day(planned, monday, monkeypatch):
    at(monkeypatch, monday + dt.timedelta(days=3))
    finish(planned, "Legs")
    assert plan_of(planned)["tue"] == [] and ("strength", "Legs") in plan_of(planned)["thu"]


def test_finished_without_a_connection_counts_for_the_evening_it_was_done(planned, monday, monkeypatch):
    at(monkeypatch, monday + dt.timedelta(days=2), hour=7)  # Finish gets through on Wednesday morning
    s = finish(planned, "Legs", endedSecondsAgo=10 * 3600)
    assert plan_of(planned)["tue"] == [("strength", "Legs")] and plan_of(planned)["wed"] == []
    assert planned.get(f"/api/sessions/{s['id']}/result").json()["when"].startswith("Tuesday")


def test_a_run_ticked_off_early_and_taken_back(planned):
    s = find(planned, "Easy run")
    assert planned.post(f"/api/workouts/{s['id']}/done", json={"minutes": 40}).status_code == 200
    assert plan_of(planned)["mon"] == [("endurance", "Easy run")] and plan_of(planned)["thu"] == []
    assert planned.delete(f"/api/workouts/{s['id']}/done").status_code == 200
    assert plan_of(planned)["mon"] == [] and plan_of(planned)["thu"] == [("endurance", "Easy run")]


def test_a_past_run_ticked_off_later_stays_on_its_day(planned, monday, monkeypatch):
    at(monkeypatch, monday + dt.timedelta(days=5))
    s = find(planned, "Easy run")
    planned.post(f"/api/workouts/{s['id']}/done", json={"minutes": 40})
    assert plan_of(planned)["thu"] == [("endurance", "Easy run")]


def test_deleting_what_was_done_early_opens_it_on_its_own_day(planned):
    finish(planned, "Upper body")
    item = next(i for w in planned.get("/api/activities/weeks").json() for i in w["items"] if i["title"] == "Upper body")
    assert planned.delete(f"/api/activities/{item['id']}").status_code == 204
    assert plan_of(planned)["mon"] == [] and find(planned, "Upper body")["status"] == "planned"
    assert plan_of(planned)["sat"] == [("strength", "Upper body")]


def test_next_weeks_session_done_this_week_is_not_planned_there_again(planned, monday, monkeypatch):
    from app.db import SessionLocal
    from app.models import PlannedSession, PlanWeek
    s = find(planned, "Legs", offset=1)
    planned.post(f"/api/sessions/{s['id']}/finish", json={"durationSeconds": 3000})
    editor(planned, name="Same, other name")
    assert plan_of(planned, 1)["tue"] == [] and len(sessions(planned, 1)) == 2
    assert plan_of(planned)["mon"] == [("strength", "Legs")] and plan_of(planned)["tue"] == [("strength", "Legs")]
    with SessionLocal() as db:
        row = db.scalar(select(PlannedSession).where(PlannedSession.slug == s["id"]))
        assert db.get(PlanWeek, row.week_id).week_start == monday


# ---- changing the program --------------------------------------------------------------------------------
def test_editing_the_program_does_not_bring_back_what_was_done(planned, monday):
    finish(planned, "Upper body")
    p = planned.get("/api/program/draft").json()["program"]
    renamed = [w | {"title": "Push and pull"} if w["title"] == "Upper body" else w for w in p["workouts"]]
    editor(planned, workouts=[{k: w[k] for k in ("day", "kind", "title", "minutes", "sport")} | (
        {"steps": w["steps"]} if w["kind"] == "endurance" else
        {"exercises": [{k: x[k] for k in ("id", "sets", "reps", "seconds")} for x in w["exercises"]]}) for w in renamed])
    assert plan_of(planned)["mon"] == [("strength", "Upper body")] and plan_of(planned)["sat"] == []
    assert plan_of(planned, 1)["sat"] == [("strength", "Push and pull")]


def shorten(c, use, monday):
    """Only Saturday this week: one short gym session with the most important of both. Applied."""
    short = only(week(monday, sat=[gym("Everything in 40 minutes", [ex("barbell-squat", 2, 6), ex("romanian-dead-lift", 2, 8),
                                                                    ex("bench-press", 2), ex("pull-ups", 2)], minutes=40)]),
                 monday, 1, 3, 5, left_out=[{"workout": "Easy run", "why": "No day for it."}])
    _, said = chat(c, use, short, text="Only Saturday, 40 minutes")
    assert not said[0].is_error, said[0].content
    assert c.post("/api/coach/proposal/confirm").json()["ok"]


def test_a_short_week_stays_when_the_program_is_edited(planned, use, monday):
    shorten(planned, use, monday)
    before = plan_of(planned)
    assert before["tue"] == before["thu"] == [] and before["sat"] == [("strength", "Everything in 40 minutes")]
    finish(planned, "Everything in 40 minutes")
    for name in ("Edited once", "Edited twice"):
        assert editor(planned, name=name)["weekAgreed"] is True
        got = plan_of(planned)
        assert got["mon"] == [("strength", "Everything in 40 minutes")] and not got["tue"] and not got["thu"] and not got["sat"]
    assert plan_of(planned, 1)["tue"] == [("strength", "Legs")]


def test_a_new_program_from_the_coach_starts_after_the_short_week(planned, use, monday):
    shorten(planned, use, monday)
    new = prog(week(monday, wed=[gym("New plan", UPPER)])) | {"confirm": False}
    planned.put("/api/profile/availability", json={"days": [{"day": "Wed", "on": True, "minutes": 60}]})
    use([[call("propose_program", new)], "Here it is."])
    planned.post("/api/coach/messages", json={"text": "Change my program"})
    assert "This week stays" in planned.post("/api/coach/proposal/confirm").json()["message"]
    assert plan_of(planned)["wed"] == [] and plan_of(planned, 1)["wed"] == [("strength", "New plan")]


def test_a_sample_plan_started_after_a_short_week_takes_its_place(planned, use, monday):
    shorten(planned, use, monday)
    first = planned.get("/api/sample-plans").json()["plans"][0]
    start = planned.get(f"/api/sample-plans/{first['id']}").json()
    v = start["variants"][0]["id"]
    r = planned.post(f"/api/sample-plans/{first['id']}/start", json={
        "variant": v, "days": start["start"]["days"][v], "weeks": 6, "sport": "", "keep": False})
    assert r.status_code == 200, r.text
    assert "Everything in 40 minutes" not in [s["title"] for s in sessions(planned)] and sessions(planned)
    assert planned.get("/api/program").json()["program"]["weekAgreed"] is False
    assert planned.post("/api/coach/proposal/undo").status_code == 404  # its Undo would bring the old program back


def test_undo_after_the_short_session_was_done_does_not_double_it(planned, use, monday, monkeypatch):
    shorten(planned, use, monday)
    at(monkeypatch, monday + dt.timedelta(days=5))
    finish(planned, "Everything in 40 minutes")
    assert planned.post("/api/coach/proposal/undo").json()["ok"]
    assert plan_of(planned)["sat"] == [("strength", "Everything in 40 minutes")]


# ---- the goal stays the goal ----------------------------------------------------------------------------
def test_a_short_week_does_not_touch_the_goal(planned, use, monday):
    before = planned.get("/api/profile").json()
    assert before["parsed"][0]["label"] == "Health first"
    shorten(planned, use, monday)
    after = planned.get("/api/profile").json()
    assert (after["parsed"], after["statement"]) == (before["parsed"], before["statement"])


def test_a_card_shown_before_the_update_can_still_be_applied(planned, use, monday):
    from app.db import SessionLocal
    from app.models import CoachMessage
    _, said = chat(planned, use, only(week(monday, tue=[gym("Legs", [ex("barbell-squat", 2, 6), ex("romanian-dead-lift", 2, 8)])]), monday, 1))
    assert not said[0].is_error, said[0].content
    with SessionLocal() as db:
        m = db.scalar(select(CoachMessage).where(CoachMessage.payload["kind"].astext == "plan_proposal"))
        m.payload = {**m.payload, "args": {**m.payload["args"], "understood": ["Only this week"], "focus_groups": None}}
        db.commit()
    assert planned.post("/api/coach/proposal/confirm").json()["ok"]


# ---- whose program it is -----------------------------------------------------------------------------------
def test_the_coach_knows_the_plan_the_user_started_and_does_not_suggest_another(fresh, use, monday):
    setup(fresh)
    plan_id = "get-fitter"
    start = fresh.get(f"/api/sample-plans/{plan_id}").json()
    v = start["variants"][0]["id"]
    assert fresh.post(f"/api/sample-plans/{plan_id}/start", json={
        "variant": v, "days": start["start"]["days"][v], "weeks": 8, "sport": start["start"]["sports"][0]["id"] if start["start"]["sports"] else ""}).status_code == 200
    fake = use([[call("get_program", {})], [call("update_profile", {"availability": [{"day": "fri", "on": True}]})], "Apply it?"])
    fresh.post("/api/coach/messages", json={"text": "I can also train on Friday"})
    got = json.loads(fake.calls[1]["messages"][-1].tool_results[0].content)
    assert got["made_by"].startswith("the user") and start["name"] in got["made_by"] and "by_you" not in got["program"]
    assert start["name"] in fresh.get("/api/coach/view").json()["sample"]  # in the context of every call too
    # applying a profile card without an agreed approach used to ask for one, which then replaced the plan
    assert "suggestApproach" not in fresh.post("/api/coach/proposal/confirm").json()


# ---- names and dates ------------------------------------------------------------------------------------
def test_no_second_gym_or_exercise_of_the_same_name(fresh):
    assert fresh.post("/api/gyms", json={"name": "Home"}).status_code < 300
    r = fresh.post("/api/gyms", json={"name": " home "})
    assert r.status_code == 409 and "already have a gym called home" in r.json()["detail"]
    row = {"name": "Door row", "category": "strength", "logging": "reps", "primary": ["middle back"]}
    first = fresh.post("/api/exercises", json=row).json()
    assert fresh.post("/api/exercises", json=row | {"name": "DOOR ROW"}).status_code == 409
    other = fresh.post("/api/exercises", json=row | {"name": "Towel row"}).json()
    assert fresh.put(f"/api/exercises/{other['id']}", json=row).status_code == 409
    assert fresh.put(f"/api/exercises/{first['id']}", json=row).status_code == 200  # saved under its own name
    fresh.delete(f"/api/exercises/{first['id']}")
    assert fresh.post("/api/exercises", json=row).status_code < 300  # a deleted one does not hold the name


def test_a_body_weight_needs_a_likely_year(fresh):
    r = fresh.post("/api/body-weight", json={"kg": 75, "date": "1900-01-01"})
    assert r.status_code == 409 and "Check the year" in r.json()["detail"]
    assert fresh.post("/api/body-weight", json={"kg": 75, "date": "2015-05-01"}).status_code == 200


def test_two_sessions_of_one_day_keep_the_better_max(fresh, monday, monkeypatch):
    """The exercise's line has one value a day: the best of the day, also when the second session was lighter or goes."""
    at(monkeypatch, monday)
    ids = []
    for weight in (100, 60):
        r = fresh.post("/api/plan/train-now", json={"exercises": [{"id": "barbell-squat", "sets": 1, "reps": 5}]})
        assert r.status_code == 200, r.text
        ids.append(r.json()["id"])
        fresh.post(f"/api/sessions/{ids[-1]}/sets", json={"exercise": "barbell-squat", "set": 1, "weight": weight, "reps": 5})
        assert fresh.post(f"/api/sessions/{ids[-1]}/finish", json={"durationSeconds": 600}).status_code == 200
    line = lambda: [p["e1rm"] for p in fresh.get("/api/exercises/barbell-squat").json()["history"]]  # noqa: E731
    assert line() == [116.7]
    light = fresh.get(f"/api/sessions/{ids[1]}/result").json()["activityId"]
    assert fresh.delete(f"/api/activities/{light}").status_code == 204
    assert line() == [116.7]
    heavy = fresh.get(f"/api/sessions/{ids[0]}/result").json()["activityId"]
    fresh.delete(f"/api/activities/{heavy}")
    assert line() == []

"""Training without fixed days (Settings › Coach › Training days: Any day): the week is a list worked through at one's own
pace, with a rough plan of how often each workout comes (services/any_day.py). And in both modes: something recorded on
another day than planned counts for the workout still open that week."""
import datetime as dt
import json

import pytest
from sqlalchemy import select

from app.models import User
from app.services import clock
from tests.ai.conftest import call
from tests.test_by_hand import post, undo
from tests.test_done_early import at, editor, find, finish, planned  # noqa: F401
from tests.test_planning import fresh, monday, use  # noqa: F401
from tests.test_short_week import day
from tests.test_user_wishes import plan_of


def choose(c, mode):
    r = c.put("/api/accounts/me", json={"trainingDays": mode})
    assert r.status_code == 200, r.text
    assert c.get("/api/auth/me").json()["user"]["trainingDays"] == mode


def get(c, offset=0):
    return c.get(f"/api/plan/week?offset={offset}").json()


def titles(c, offset=0):
    return [s["title"] for s in get(c, offset)["open"]]


def amounts(c, offset=0):
    return {a["title"]: (a["n"], a["done"]) for a in get(c, offset)["amounts"]}


def judged(i):
    """Planned against done of one week as Progress and the coach count it, -1 = this week."""
    from app.db import SessionLocal
    from app.services import progress
    with SessionLocal() as db:
        return progress.consistency(db, db.scalar(select(User)))["weeks"][i]


def rough(c, week_, status=200, **n):
    """rough(c, monday, Legs=2): kind and name as the window has them."""
    names = {a["title"].replace(" ", "_"): a for a in get(c, (dt.date.fromisoformat(week_) - clock.monday(clock.today())).days // 7)["amounts"]}
    r = c.put("/api/plan/amounts", json={"week": week_, "amounts": [
        {"kind": names[k]["kind"], "title": names[k]["title"], "n": v} for k, v in n.items()]})
    assert r.status_code == status, r.text
    return r.json()


@pytest.fixture
def free(planned):  # noqa: F811
    """Legs, an easy run and the upper body in this order, without fixed days; it is Monday noon."""
    choose(planned, "any")
    return planned


def test_an_own_activity_keeps_its_weekday(free):
    r = free.post("/api/profile/own-activities", json={"title": "Dance class", "repeat": "weekly", "day": "Fri", "minutes": 60, "intensity": "moderate"})
    assert r.status_code in (200, 201), r.text
    assert plan_of(free)["fri"] == [("other", "Dance class")] and "Dance class" not in titles(free) + list(amounts(free))


# ---- the week as a list ---------------------------------------------------------------------------------------
def test_the_open_workouts_are_a_list_and_the_days_hold_what_was_done(free, monday):
    w = get(free)
    assert w["anyDay"] and titles(free) == ["Legs", "Easy run", "Upper body"] and not any(d["sessions"] for d in w["days"])
    assert w["count"] == {"done": 0, "total": 3}
    s = next(x for x in w["open"] if x["title"] == "Upper body")
    assert free.get(f"/api/sessions/{s['id']}").json()["day"] == ""  # no weekday to read anywhere
    free.post(f"/api/sessions/{s['id']}/finish", json={"durationSeconds": 3000})
    assert plan_of(free)["mon"] == [("strength", "Upper body")] and titles(free) == ["Legs", "Easy run"]
    assert get(free)["count"] == {"done": 1, "total": 3}
    assert "moved" not in free.get(f"/api/sessions/{s['id']}").json()["day"]


def test_fixed_days_know_nothing_of_it(planned):  # noqa: F811
    w = get(planned)
    assert not {"anyDay", "open", "amounts"} & set(w)


def test_nothing_is_missed_before_the_week_is_over(free, use, monday, monkeypatch):
    at(monkeypatch, monday + dt.timedelta(days=4))
    assert titles(free) == ["Legs", "Easy run", "Upper body"]
    assert judged(-1)["planned"] == 0
    fake = use([[call("get_week_plan", {})], "Three are open."])
    free.post("/api/coach/messages", json={"text": "How is my week?"})
    rows = json.loads(fake.calls[1]["messages"][-1].tool_results[0].content)["sessions"]
    assert {r["status"] for r in rows} == {"planned"} and not any("planned_for" in r for r in rows)
    assert {r["date"] for r in rows if r["title"] != "Upper body"} == {day(monday, 4)}
    assert '"training_days": "any"' in str(fake.calls[0]["system"].context if hasattr(fake.calls[0]["system"], "context") else fake.calls[0]["system"])


def test_a_new_week_starts_with_its_own_workouts_and_the_old_ones_can_still_be_done(free, monday, monkeypatch):
    at(monkeypatch, monday + dt.timedelta(days=6))
    get(free)
    at(monkeypatch, monday + dt.timedelta(days=7))
    assert titles(free) == ["Legs", "Easy run", "Upper body"] == titles(free, -1)
    assert judged(-2)["planned"] == 3  # over: now they are missed
    old = next(s for s in get(free, -1)["open"] if s["title"] == "Easy run")
    assert free.post(f"/api/workouts/{old['id']}/done", json={"minutes": 40}).status_code == 200
    assert plan_of(free)["mon"] == [("endurance", "Easy run")] and titles(free, -1) == ["Legs", "Upper body"]


def test_a_run_ticked_off_counts_today_and_goes_back_into_the_list(free, monday, monkeypatch):
    at(monkeypatch, monday + dt.timedelta(days=5))
    s = next(x for x in get(free)["open"] if x["title"] == "Easy run")
    free.post(f"/api/workouts/{s['id']}/done", json={"minutes": 40})
    assert plan_of(free)["sat"] == [("endurance", "Easy run")] and plan_of(free)["thu"] == []
    free.delete(f"/api/workouts/{s['id']}/done")
    assert titles(free) == ["Legs", "Easy run", "Upper body"]


def test_back_to_fixed_days_everything_stands_on_its_day_again(planned, monday, monkeypatch):  # noqa: F811
    before = plan_of(planned)
    choose(planned, "any")
    at(monkeypatch, monday + dt.timedelta(days=4))
    get(planned)
    choose(planned, "fixed")
    assert plan_of(planned) == before


def test_changing_the_program_neither_doubles_nor_loses_what_is_open(free, monday, monkeypatch):
    at(monkeypatch, monday + dt.timedelta(days=4))
    get(free)
    editor(free, name="Changed")
    assert titles(free) == ["Legs", "Easy run", "Upper body"]


def test_a_new_program_takes_the_place_of_what_was_open(free, use, monday, monkeypatch):
    at(monkeypatch, monday + dt.timedelta(days=4))
    get(free)
    r = free.post("/api/sample-plans/full-body-twice/start", json={"days": [4, 6], "weeks": 6})
    assert r.status_code == 200, r.text
    assert "Legs" not in titles(free) and "Easy run" not in titles(free)


# ---- the rough plan ---------------------------------------------------------------------------------------------
def test_the_rough_plan_of_one_week(free, monday):
    assert amounts(free) == {"Legs": (1, 0), "Easy run": (1, 0), "Upper body": (1, 0)}
    said = rough(free, monday.isoformat(), Legs=0, Easy_run=3)
    assert sorted(titles(free)) == ["Easy run"] * 3 + ["Upper body"]
    assert amounts(free) == {"Legs": (0, 0), "Easy run": (3, 0), "Upper body": (1, 0)} and get(free)["count"]["total"] == 4
    assert titles(free, 1) == ["Legs", "Easy run", "Upper body"]  # the program stays
    editor(free, name="Changed")  # and filling the week again changes nothing of it
    assert amounts(free) == {"Legs": (0, 0), "Easy run": (3, 0), "Upper body": (1, 0)}
    said = rough(free, monday.isoformat(), Legs=1, Easy_run=1)
    assert titles(free) == ["Legs", "Easy run", "Upper body"]
    undo(free, said)
    assert amounts(free) == {"Legs": (0, 0), "Easy run": (3, 0), "Upper body": (1, 0)}


def test_the_rough_plan_of_next_week_and_undo(free, monday):
    nxt = (monday + dt.timedelta(days=7)).isoformat()
    said = rough(free, nxt, Upper_body=2, Easy_run=0)
    assert amounts(free, 1) == {"Legs": (1, 0), "Upper body": (2, 0), "Easy run": (0, 0)}
    undo(free, said)
    assert titles(free, 1) == ["Legs", "Easy run", "Upper body"]


def test_what_is_done_stays_in_the_rough_plan(free, monday):
    s = next(x for x in get(free)["open"] if x["title"] == "Easy run")
    free.post(f"/api/workouts/{s['id']}/done", json={"minutes": 40})
    assert amounts(free)["Easy run"] == (1, 1)
    assert "done" in rough(free, monday.isoformat(), 409, Easy_run=0)["detail"]
    rough(free, monday.isoformat(), Easy_run=2)
    assert sorted(titles(free)) == ["Easy run", "Legs", "Upper body"] and amounts(free)["Easy run"] == (2, 1)


def test_a_week_that_is_over_has_no_rough_plan(free, monday):
    r = free.put("/api/plan/amounts", json={"week": (monday - dt.timedelta(days=7)).isoformat(),
                                            "amounts": [{"kind": "strength", "title": "Legs", "n": 1}]})
    assert r.status_code == 409
    assert get(free, -1)["amounts"] == []


# ---- the widget ---------------------------------------------------------------------------------------------------
def test_the_widget_shows_the_next_one_of_the_list(free, monday):
    days = free.get("/api/widget").json()["days"]
    assert [(d["tag"], d["title"]) for d in days[:3]] == [("Next", "Legs")] * 3
    legs = next(s for s in get(free)["open"] if s["title"] == "Legs")
    free.post(f"/api/sessions/{legs['id']}/finish", json={"durationSeconds": 3000})
    days = free.get("/api/widget").json()["days"]
    assert (days[0]["tag"], days[0]["title"], days[0]["meta"]) == ("Done today", "Legs", "Next: Easy run")
    assert days[0]["quick"]["sub"] == "Easy run" and days[1]["title"] == "Easy run"
    for s in get(free)["open"]:
        path = f"/api/workouts/{s['id']}/done" if s["kind"] == "endurance" else f"/api/sessions/{s['id']}/finish"
        free.post(path, json={})
    assert (days := free.get("/api/widget").json()["days"])[1]["title"] == "All done" and "Next week: Legs" == days[1]["meta"]


# ---- done on another day than planned, in both modes ----------------------------------------------------------------
@pytest.mark.parametrize("mode", ["fixed", "any"])
def test_a_run_logged_on_another_day_counts_for_the_open_one(planned, monday, monkeypatch, mode):  # noqa: F811
    choose(planned, mode)
    at(monkeypatch, monday + dt.timedelta(days=5))
    said = post(planned, "/activities/log", sport="run", title="Run", minutes=35, intensity="easy", date=day(monday, 2))
    assert "Counts as “Easy run”" in said["message"]
    assert plan_of(planned)["wed"] == [("endurance", "Easy run")] and plan_of(planned)["thu"] == []
    assert get(planned)["count"] == {"done": 1, "total": 3}
    assert planned.delete(f"/api/activities/{said['id']}").status_code == 204  # and its day has it back
    assert (titles(planned) == ["Legs", "Easy run", "Upper body"]) if mode == "any" else plan_of(planned)["thu"] == [("endurance", "Easy run")]


def test_a_short_run_or_another_sport_is_not_the_open_one(planned, monday):  # noqa: F811
    for sport, minutes in (("run", 15), ("ride", 40)):
        said = post(planned, "/activities/log", sport=sport, title=sport.capitalize(), minutes=minutes, intensity="easy", date=day(monday, 0))
        assert "Counts" not in said["message"]
    assert plan_of(planned)["thu"] == [("endurance", "Easy run")]

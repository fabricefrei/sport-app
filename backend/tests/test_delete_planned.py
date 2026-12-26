"""One workout taken out of the plan by hand: only that one, or with the rest of the week adapted; it stays away when the
week is filled again, and Undo brings it back (services/delete_planned.py)."""
import datetime as dt

from sqlalchemy import select

from app.db import SessionLocal
from app.models import PlanWeek
from tests.test_done_early import EASY, at, editor, find, finish, planned  # noqa: F401
from tests.test_planning import STRETCH, fresh, gym, monday, prog, run, sessions, setup, use, week  # noqa: F401
from tests.test_short_week import LEGS, UPPER, day, plan
from tests.test_training_rules import ride
from tests.test_user_wishes import every_day, plan_of


def delete(c, item, **body):
    r = c.post("/api/plan/delete", json={"id": item, **body})
    assert r.status_code == 200, r.text
    return r.json()["message"]


def restore(c, item, **body):
    assert c.post("/api/plan/restore", json={"id": item, **body}).status_code == 204


def test_only_this_one_goes_and_stays_away(planned):
    before = plan_of(planned)
    run_ = find(planned, "Easy run")
    assert delete(planned, run_["id"]) == "Easy run deleted."
    assert plan_of(planned) == before | {"thu": []}
    assert planned.get(f"/api/workouts/{run_['id']}").status_code == 404
    assert planned.get("/api/plan/week").json()["count"]["total"] == 2
    assert plan_of(planned, 1)["thu"] == [("endurance", "Easy run")]  # next week keeps it
    editor(planned, name="Changed")  # this week is filled again
    assert plan_of(planned) == before | {"thu": []}
    restore(planned, run_["id"])
    assert plan_of(planned) == before and find(planned, "Easy run")["id"] == run_["id"]
    editor(planned, name="Changed again")
    assert plan_of(planned) == before


def test_a_week_out_of_date_stays_out_of_date(planned, monday, monkeypatch):
    at(monkeypatch, monday, hour=13)
    planned.put("/api/profile", json={"statement": "Something else entirely, please"})
    assert planned.get("/api/plan/week").json()["stale"] is True
    s = find(planned, "Legs")["id"]
    delete(planned, s)
    assert planned.get("/api/plan/week").json()["stale"] is True
    restore(planned, s)
    assert planned.get("/api/plan/week").json()["stale"] is True


def test_the_rest_of_the_week_takes_it_over(planned, monday):
    setup(planned)  # Mon, Tue, Thu, Sat
    legs = find(planned, "Legs")
    before = plan_of(planned)
    assert delete(planned, legs["id"], rework=True) == "Legs: now on Monday."
    after = plan_of(planned)
    assert after["mon"] == [("strength", "Legs")] and after["tue"] == [] and after["thu"] == before["thu"]
    assert planned.get(f"/api/sessions/{legs['id']}").json()["date"] == day(monday, 0)
    editor(planned, name="Changed")  # a week reworked for once stays as it is
    assert plan_of(planned) == after
    restore(planned, legs["id"])
    assert plan_of(planned) == before


def test_without_a_free_day_its_essentials_join_another_session(fresh, use, monday, monkeypatch):
    at(monkeypatch, monday)
    setup(fresh, days=("Mon", "Tue"))
    plan(fresh, use, week(monday, mon=[gym("Upper body", UPPER, minutes=40)], tue=[gym("Legs", LEGS)]))
    before = plan_of(fresh)
    legs = find(fresh, "Legs")
    assert delete(fresh, legs["id"], rework=True) == "Legs: its most important exercises are in Upper body on Monday now."
    assert plan_of(fresh)["tue"] == []
    upper = fresh.get(f"/api/sessions/{find(fresh, 'Upper body')['id']}").json()
    assert "barbell-squat" in [x["id"] for x in upper["exercises"]]
    restore(fresh, legs["id"])
    assert plan_of(fresh) == before
    upper = fresh.get(f"/api/sessions/{find(fresh, 'Upper body')['id']}").json()
    assert "barbell-squat" not in [x["id"] for x in upper["exercises"]]


def test_the_only_hard_session_takes_the_place_of_an_easy_one(fresh, use, monday, monkeypatch):
    at(monkeypatch, monday)
    setup(fresh, days=("Tue", "Thu"))
    plan(fresh, use, week(monday, tue=[run()], thu=[ride(60)]))
    hard = find(fresh, "VO2max intervals")
    assert delete(fresh, hard["id"], rework=True) == "VO2max intervals: now on Thursday, in place of Long Z2 ride."
    assert plan_of(fresh)["thu"] == [("endurance", "VO2max intervals")] and plan_of(fresh)["tue"] == []


def test_a_stretch_needs_no_rework_and_what_is_done_stays(fresh, use, monday, monkeypatch):
    at(monkeypatch, monday)
    every_day(fresh)
    plan(fresh, use, week(monday, mon=[gym("Upper body", UPPER)], tue=[gym("Legs", LEGS)], sat=[STRETCH]))
    finish(fresh, "Upper body")
    stretch = next(s for s in sessions(fresh) if s["kind"] == "mobility")
    assert delete(fresh, stretch["id"], rework=True).endswith("deleted. The rest of the week fits as it is.")
    done = find(fresh, "Upper body")["id"]
    assert fresh.post("/api/plan/delete", json={"id": done}).status_code == 409
    at(monkeypatch, monday + dt.timedelta(days=2))  # Legs was missed on Tuesday
    delete(fresh, find(fresh, "Legs")["id"], rework=True)
    assert plan_of(fresh)["mon"] == [("strength", "Upper body")] and plan_of(fresh)["tue"] == []
    assert [d for d, x in plan_of(fresh).items() if ("strength", "Legs") in x] == ["wed"]


def test_a_missed_one_comes_back_to_its_day(planned, monday, monkeypatch):
    before = plan_of(planned)
    at(monkeypatch, monday + dt.timedelta(days=2))
    legs = find(planned, "Legs")["id"]
    delete(planned, legs, rework=True)
    assert plan_of(planned)["tue"] == []
    restore(planned, legs)
    assert plan_of(planned) == before


def test_a_started_session_is_stopped_first(planned):
    s = find(planned, "Legs")["id"]
    first = planned.get(f"/api/sessions/{s}").json()["exercises"][0]["id"]
    planned.post(f"/api/sessions/{s}/sets", json={"exercise": first, "set": 1, "weight": 40, "reps": 8})
    assert planned.post("/api/plan/delete", json={"id": s}).status_code == 409


def test_a_new_program_starts_without_what_was_deleted(planned):
    delete(planned, find(planned, "Easy run")["id"])
    assert planned.post("/api/sample-plans/first-steps/start", json={"days": [0, 3], "weeks": 4}).status_code == 200
    with SessionLocal() as db:
        assert all(w.deleted == [] for w in db.scalars(select(PlanWeek)))


def test_a_class_goes_on_that_date_only(planned, use, monday):
    added = planned.post("/api/profile/own-activities", json={"title": "Dance class", "when": "weekly", "day": "Wed", "minutes": 60,
                                                            "intensity": "moderate", "loads": []})
    assert added.status_code == 200, added.text
    dance = find(planned, "Dance class")
    wednesday = day(monday, 2)
    assert planned.get("/api/plan/week").json()["days"][2]["iso"] == wednesday
    assert planned.post("/api/plan/delete", json={"id": dance["id"], "date": day(monday, 3)}).status_code == 404
    delete(planned, dance["id"], date=wednesday)
    assert plan_of(planned)["wed"] == [] and plan_of(planned, 1)["wed"] == [("other", "Dance class")]
    assert len(planned.get("/api/profile").json()["ownActivities"]) == 1
    fake = use(["Fine."])
    planned.post("/api/coach/messages", json={"text": "How is my week?"})
    assert f'"not_on": ["{wednesday}"]' in fake.calls[0]["system"].context
    restore(planned, dance["id"], date=wednesday)
    assert plan_of(planned)["wed"] == [("other", "Dance class")]


def test_nobody_else_can_delete_it(planned, make_user):
    s = find(planned, "Legs")["id"]
    make_user("other", "other-password")
    planned.post("/api/auth/logout")
    assert planned.post("/api/auth/login", json={"username": "other", "password": "other-password"}).status_code == 200
    assert planned.post("/api/plan/delete", json={"id": s}).status_code == 404
    assert planned.post("/api/plan/restore", json={"id": s}).status_code == 404

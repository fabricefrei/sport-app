"""What was done on the phone without a connection and gets through later (frontend/js/outbox.js): it counts for the time
it was done, twice is once, and what was trained stays when the plan changed on the server meanwhile."""
import datetime as dt

from sqlalchemy import delete, select, update

from app.db import SessionLocal
from app.models import Activity, PlannedSession
from app.services import clock, coach_ai
from tests.test_done_early import at, find, finish, planned  # noqa: F401
from tests.test_planning import fresh, monday, use  # noqa: F401
from tests.test_user_wishes import plan_of


def kept_body(c, s, date):
    """The session as the phone would send it, read while there was a connection."""
    view = c.get(f"/api/sessions/{s['id']}").json()
    return {"date": date.isoformat(), "kind": view["kind"], "title": view["title"], "minutes": view["minutes"],
            "exercises": [{"id": x["id"], "sets": x["sets"], "reps": x.get("reps"), "seconds": x.get("seconds")} for x in view["exercises"]]}


def forget(slug):
    with SessionLocal() as db:
        db.execute(delete(PlannedSession).where(PlannedSession.slug == slug))
        db.commit()


def test_a_run_ticked_off_offline_counts_for_the_evening_it_was_done(planned, monday, monkeypatch):
    s = find(planned, "Easy run")  # planned for Thursday, done on Tuesday evening, sent on Wednesday morning
    at(monkeypatch, monday + dt.timedelta(days=2), hour=7)
    assert planned.post(f"/api/workouts/{s['id']}/done", json={"minutes": 40, "doneSecondsAgo": 10 * 3600}).status_code == 200
    assert plan_of(planned)["tue"][-1] == ("endurance", "Easy run") and plan_of(planned)["wed"] == []


def test_a_run_the_watch_brought_first_is_not_there_twice(planned, monday):
    s = find(planned, "Easy run")
    with SessionLocal() as db:
        row = db.scalar(select(PlannedSession).where(PlannedSession.slug == s["id"]))
        row.status = "done"
        db.add(Activity(user_id=row.user_id, source="garmin", external_id="1", kind="endurance", title="Run", minutes=41,
                        start=clock.now(), metrics={}, matched_session_id=row.id))
        db.commit()
    assert planned.post(f"/api/workouts/{s['id']}/done", json={"minutes": 40}).status_code == 200
    with SessionLocal() as db:
        assert [a.source for a in db.scalars(select(Activity))] == ["garmin"]


def test_a_finish_sent_twice_is_one_finish(planned, monkeypatch):
    asked = []
    monkeypatch.setattr(coach_ai, "next_weights_in_background", lambda *a: asked.append(a))
    s = finish(planned, "Legs", endedSecondsAgo=20)
    assert planned.post(f"/api/sessions/{s['id']}/finish", json={"durationSeconds": 3000, "endedSecondsAgo": 40}).status_code == 200
    assert len(asked) == 1
    with SessionLocal() as db:
        assert len(list(db.scalars(select(Activity)))) == 1


def test_a_finish_after_three_weeks_is_taken(planned):
    finish(planned, "Legs", endedSecondsAgo=21 * 86400)


def test_what_was_trained_is_there_again_when_the_plan_changed(planned, monday):
    s = find(planned, "Legs")
    body = kept_body(planned, s, monday + dt.timedelta(days=1))
    first = body["exercises"][0]["id"]
    forget(s["id"])
    with SessionLocal() as db:  # the new plan has another gym session on that day
        old = db.scalar(select(PlannedSession).where(PlannedSession.kind == "strength"))
        db.add(PlannedSession(user_id=old.user_id, slug="new", date=monday + dt.timedelta(days=1), kind="strength",
                              title="Other", minutes=50, status="planned", content={"exercises": []}))
        db.commit()
    log = {"exercise": first, "set": 1, "weight": 60, "reps": 5}
    assert planned.post(f"/api/sessions/{s['id']}/sets", json=log).status_code == 404
    assert planned.post(f"/api/sessions/{s['id']}/keep", json=body).status_code == 204
    assert planned.post(f"/api/sessions/{s['id']}/keep", json=body).status_code == 204  # once more changes nothing
    assert planned.post(f"/api/sessions/{s['id']}/sets", json=log).status_code == 200
    assert planned.post(f"/api/sessions/{s['id']}/finish", json={"durationSeconds": 3000}).status_code == 200
    assert [t for day in plan_of(planned).values() for t in day if t[0] == "strength"] == [("strength", "Legs"), ("strength", "Upper body")]


def test_an_exercise_the_new_plan_left_out_is_back(planned, monday):
    s = find(planned, "Legs")
    body = kept_body(planned, s, monday + dt.timedelta(days=1))
    with SessionLocal() as db:
        db.execute(update(PlannedSession).where(PlannedSession.slug == s["id"]).values(content={"exercises": []}))
        db.commit()
    assert planned.post(f"/api/sessions/{s['id']}/keep", json=body).status_code == 204
    assert [x["id"] for x in planned.get(f"/api/sessions/{s['id']}").json()["exercises"]] == [x["id"] for x in body["exercises"]]


def test_a_name_that_went_to_another_day_is_left_alone(planned, monday):
    s = find(planned, "Legs")
    body = kept_body(planned, s, monday + dt.timedelta(days=4))
    assert planned.post(f"/api/sessions/{s['id']}/keep", json=body).status_code == 409


def test_nobody_keeps_a_session_for_someone_else(planned, make_user, monday):
    from fastapi.testclient import TestClient

    from app.main import create_app

    s = find(planned, "Legs")
    body = kept_body(planned, s, monday + dt.timedelta(days=1))
    make_user("sam")
    with TestClient(create_app()) as other:
        other.post("/api/auth/login", json={"username": "sam", "password": "secret-pw"})
        assert other.post(f"/api/sessions/{s['id']}/keep", json=body).status_code == 204  # their own, not Alex's
        assert other.post(f"/api/sessions/{s['id']}/sets", json={"exercise": body["exercises"][0]["id"], "set": 1, "weight": 5, "reps": 5}).status_code == 200
    assert planned.get(f"/api/sessions/{s['id']}/log").json()["sets"] == []

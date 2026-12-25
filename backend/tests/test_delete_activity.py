"""Deleting something that was done: the planned session is open again, a gym session's sets go with it, and a deleted
Garmin recording is not imported a second time."""
import json

from sqlalchemy import select

from app.models import Activity, PlannedSession, SetLog, User
from app.services import garmin_sync
from tests.test_read_endpoints import demo  # noqa: F401


def _items(client):
    return [i for w in client.get("/api/activities/weeks").json() for i in w["items"]]


def test_delete_a_gym_session_takes_its_sets_along(demo):  # noqa: F811
    from app.db import SessionLocal
    item = next(i for i in _items(demo) if i["kind"] == "strength" and i.get("id") and i["source"] == "App")
    with SessionLocal() as db:
        session_id = db.get(Activity, item["id"]).matched_session_id
    assert demo.delete(f"/api/activities/{item['id']}").status_code == 204
    assert item["id"] not in [i.get("id") for i in _items(demo)]
    with SessionLocal() as db:
        assert db.get(PlannedSession, session_id).status == "planned"
        assert db.scalar(select(SetLog.id).where(SetLog.session_id == session_id)) is None
    assert demo.delete(f"/api/activities/{item['id']}").status_code == 404


def test_a_deleted_garmin_recording_stays_away(demo, tmp_path, monkeypatch):  # noqa: F811
    from app.db import SessionLocal
    monkeypatch.setattr(garmin_sync, "data_dir", lambda: tmp_path)
    item = next(i for i in _items(demo) if i["kind"] == "endurance" and i.get("id"))
    with SessionLocal() as db:
        a = db.get(Activity, item["id"])
        a.source, a.external_id, user_id = "garmin", "4711", a.user_id
        db.commit()
    assert demo.delete(f"/api/activities/{item['id']}").status_code == 204
    assert json.loads((tmp_path / str(user_id) / "removed.json").read_text()) == ["4711"]
    with SessionLocal() as db:
        again = {"activityId": 4711, "startTimeGMT": "2026-12-10 17:00:00", "activityName": "Ride"}
        assert garmin_sync.import_activity(db, db.get(User, user_id), None, again, hr_zones=None, ftp=None) is None


def test_another_user_cannot_delete(demo):  # noqa: F811
    item = next(i for i in _items(demo) if i.get("id"))
    demo.post("/api/auth/logout")
    demo.post("/api/auth/login", json={"username": "other", "password": "other-pw"})
    assert demo.delete(f"/api/activities/{item['id']}").status_code == 404


def test_the_pages_know_what_their_delete_button_takes_away(demo):  # noqa: F811
    assert demo.post("/api/sessions/gym-full/sets", json={"exercise": "squat", "set": 1, "weight": 80, "reps": 6}).status_code < 300
    assert demo.post("/api/sessions/gym-full/finish", json={"seconds": 3000}).status_code < 300
    items = _items(demo)
    gym = next(i for i in items if i.get("href") == "#/done/gym-full")
    assert demo.get("/api/sessions/gym-full/result").json()["activityId"] == gym["id"]
    run = next(i for i in items if i.get("href") == "#/workout/run-vo2")
    assert demo.get("/api/workouts/run-vo2").json()["activityId"] == run["id"]
    # Ticked off by hand: that page takes the tick back instead.
    planned = next(s["id"] for d in demo.get("/api/plan/week").json()["days"] for s in d["sessions"]
                   if s.get("detail") == "workout" and s["status"] == "planned")
    demo.post(f"/api/workouts/{planned}/done", json={})
    ticked = demo.get(f"/api/workouts/{planned}").json()
    assert ticked["byHand"] is True and "activityId" not in ticked

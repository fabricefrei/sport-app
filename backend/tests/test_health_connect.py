"""Health Connect: the phone lists its recordings, the server says which are new, one import each, no doubles."""
import datetime as dt

import pytest
from sqlalchemy import select

from app.models import Activity, PlannedSession, User
from app.services import clock, garmin_sync
from tests.test_garmin import START, FakeGarmin, garmin, item, user  # noqa: F401

URL = "/api/integrations/health"


def rec(rid="a-1", type=33, start=START, minutes=40, **extra):  # noqa: A002
    return {"id": rid, "type": type, "start": start.isoformat(), "end": (start + dt.timedelta(minutes=minutes)).isoformat(),
            **extra}


def run(rid="a-1", **extra):
    """A run as a watch writes it that notes the heart rate once a minute."""
    return rec(rid, app="com.withings.wiscale2", distanceM=8000, elevationM=52.4,
               hr=[[s, 150] for s in range(0, 2400, 60)], **extra)


def wanted(c, *recs):
    r = c.post(f"{URL}/wanted", json={"sessions": [{k: x[k] for k in ("id", "type", "start", "end")} for x in recs]})
    assert r.status_code == 200, r.text
    return r.json()["ids"]


def send(c, body):
    r = c.post(f"{URL}/sessions", json=body)
    assert r.status_code == 200, r.text
    return r.json()


def activities(user_id):
    from app.db import SessionLocal
    with SessionLocal() as db:
        return list(db.scalars(select(Activity).where(Activity.user_id == user_id).order_by(Activity.start)))


def plan(user_id, kind="endurance", sport="run", minutes=40):
    from app.db import SessionLocal
    with SessionLocal() as db:
        db.add(PlannedSession(user_id=user_id, slug="planned", date=clock.local(START).date(), kind=kind, sport=sport,
                              title="Easy run", minutes=minutes, content={"steps": []}))
        db.commit()


def status(user_id):
    from app.db import SessionLocal
    with SessionLocal() as db:
        return db.scalar(select(PlannedSession.status).where(PlannedSession.user_id == user_id))


@pytest.fixture
def phone(client, user, garmin):  # noqa: F811
    r = client.put(URL)
    assert next(i for i in r.json() if i["id"] == "health_connect")["ok"] is True
    return client


def test_a_run_is_imported_once_and_counts_for_the_plan(phone, user):  # noqa: F811
    plan(user)
    assert wanted(phone, run()) == ["a-1"]
    assert send(phone, run()) == {"imported": True, "title": "Run", "minutes": 40, "matched": "Easy run"}
    assert wanted(phone, run()) == [] and send(phone, run()) == {"imported": False}
    [a] = activities(user)
    assert (a.source, a.kind, a.distance_km, a.minutes) == ("health", "endurance", 8.0, 40)
    assert a.metrics["avg_hr"] == 150 and a.metrics["elevation_gain_m"] == 52 and a.metrics["duration_s"] == 2400
    assert len(a.metrics["curve"]["hr"]) == 240 and None not in a.metrics["curve"]["hr"]  # no gaps between the minutes
    assert status(user) == "done"
    row = [i for w in phone.get("/api/activities/weeks").json() for i in w["items"]][0]
    assert row["source"] == "Withings" and row["matched"] is True


def test_nothing_without_a_connection(client, user):  # noqa: F811
    assert client.post(f"{URL}/wanted", json={"sessions": []}).status_code == 409
    client.put(URL)
    client.delete(URL)
    assert client.post(f"{URL}/sessions", json=run()).status_code == 409


def test_the_same_workout_from_a_second_app_is_left_out(phone, user):  # noqa: F811
    send(phone, run())
    copy = rec("strava", start=START + dt.timedelta(minutes=1), minutes=38)
    after = rec("later", start=START + dt.timedelta(minutes=45), minutes=30)
    assert wanted(phone, copy, after) == ["later"]


def test_short_walks_are_left_out_and_a_walk_does_not_tick_off_a_run(phone, user):  # noqa: F811
    plan(user)
    walk = rec("w", type=53, minutes=30)
    assert wanted(phone, rec("w0", type=53, minutes=12), walk) == ["w"]
    assert send(phone, walk)["matched"] == ""
    assert status(user) == "planned"


def test_a_garmin_recording_replaces_the_copy(phone, user):  # noqa: F811
    from app.db import SessionLocal
    plan(user, sport="ride")
    send(phone, run())
    with SessionLocal() as db:
        a = db.scalar(select(Activity).where(Activity.user_id == user))
        a.metrics = {**a.metrics, "coach": "Well done", "coach_tried": True}
        db.commit()
        garmin_sync.import_activity(db, db.get(User, user), FakeGarmin(), item(), hr_zones=None, ftp=None)
        db.commit()
    [a] = activities(user)
    assert a.source == "garmin" and a.matched_session_id and a.metrics["coach"] == "Well done"
    assert wanted(phone, run()) == []


def test_a_deleted_recording_stays_away(phone, user):  # noqa: F811
    send(phone, run())
    [a] = activities(user)
    assert phone.delete(f"/api/activities/{a.id}").status_code == 204
    assert wanted(phone, run(), rec("copy")) == []


def test_bad_input_is_refused(phone):
    assert phone.post(f"{URL}/sessions", json=rec(minutes=-5)).status_code == 422
    assert phone.post(f"{URL}/sessions", json=rec(minutes=60 * 30)).status_code == 422


def test_another_user_is_not_touched(phone, user, make_user):  # noqa: F811
    send(phone, run())
    make_user("sam", "secret-pw", "Sam")
    phone.post("/api/auth/login", json={"username": "sam", "password": "secret-pw"})
    assert phone.post(f"{URL}/wanted", json={"sessions": []}).status_code == 409
    phone.put(URL)
    assert wanted(phone, run()) == ["a-1"]

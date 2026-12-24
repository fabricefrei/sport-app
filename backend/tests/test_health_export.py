"""Workouts for Health Connect: what is given out, the estimate of the active calories, nothing twice."""
import datetime as dt

import pytest

from app.models import Activity, Metric, PlannedSession, SessionResult, SetLog
from app.services import clock, health_export
from tests.test_garmin import START, user  # noqa: F401

URL = "/api/integrations/health/export"
T0 = START.replace(microsecond=0)


def weigh(user_id, kg=80.0):
    add(Metric(user_id=user_id, metric="body_weight", value=kg, measured_on=clock.today(), source="manual"))


def add(*rows):
    from app.db import SessionLocal
    with SessionLocal() as db:
        db.add_all(rows)
        db.commit()
        return [r.id for r in rows]


def done(user_id, kind="strength", sport="", start=T0, minutes=60, title="Full body", feel=None, last_set=None,
         source="manual", km=None, **metrics):
    [sid] = add(PlannedSession(user_id=user_id, slug=f"s-{kind}-{start.timestamp()}-{title}", date=clock.local(start).date(),
                               kind=kind, sport=sport, title=title, minutes=minutes, status="done", content={}))
    if kind == "strength":
        add(SessionResult(user_id=user_id, session_id=sid, started_at=start, feel=feel))
    if last_set is not None:
        add(SetLog(user_id=user_id, session_id=sid, exercise_name="Squat", set_number=1, weight=60, reps=8, done_at=last_set))
    [aid] = add(Activity(user_id=user_id, kind=kind, title=title, start=start, minutes=minutes, distance_km=km,
                         metrics={"duration_s": minutes * 60, **metrics}, source=source, matched_session_id=sid))
    return aid, sid


def items(client):
    r = client.get(URL)
    assert r.status_code == 200, r.text
    return r.json()["items"]


def at(text):
    return dt.datetime.fromisoformat(text)


@pytest.mark.parametrize("args, kcal", [
    (("strength", "", 1.0, 80), 200),                     # (3.5 - 1) x 80 kg x 1 h
    (("strength", "", 1.0, 80, None, "hard"), 320),
    (("mobility", "", 0.5, 80), 52),
    (("endurance", "ride", 1.0, 80), 464),
    (("endurance", "run", 1.0, 80, 10.0), 800),           # 1 kcal per kg and km
    (("endurance", "run", 1.0, 80, 100.0), 1120),         # a mistyped distance is held back
    (("endurance", "walk", 1.0, 80, 5.0), 200),
    (("other", "", 1.0, 80), 240),
])
def test_the_estimate(args, kcal):
    assert health_export.active_kcal(*args) == kcal


def test_a_gym_session_is_given_out(client, user):  # noqa: F811
    weigh(user)
    aid, _ = done(user)
    [x] = items(client)
    assert (x["id"], x["type"], x["title"], x["kcal"], x["byHand"]) == (f"sport-{aid}", 45, "Full body", 200, False)
    assert at(x["start"]) == T0 and at(x["end"]) == T0 + dt.timedelta(hours=1)


def test_nothing_without_a_body_weight(client, user):  # noqa: F811
    done(user)
    assert client.get(URL).json()["needsWeight"] is True and items(client) == []


def test_a_forgotten_clock_ends_after_the_last_set(client, user):  # noqa: F811
    weigh(user)
    done(user, minutes=300, last_set=T0 + dt.timedelta(minutes=50))
    [x] = items(client)
    assert at(x["end"]) == T0 + dt.timedelta(hours=1) and x["kcal"] == 200


def test_what_a_device_recorded_is_left_out(client, user):  # noqa: F811
    weigh(user)
    _, sid = done(user)
    add(Activity(user_id=user, kind="strength", title="Strength", start=T0 + dt.timedelta(minutes=5), minutes=50, metrics={},
                 source="garmin", external_id="1"))
    assert items(client) == []
    done(user, "endurance", "run", start=T0 - dt.timedelta(days=2), source="garmin")
    assert items(client) == []


def test_entries_by_hand_do_not_lie_on_each_other(client, user):  # noqa: F811
    weigh(user)
    done(user, "endurance", "run", minutes=40, by_hand=True, title="Run")
    done(user, "mobility", minutes=20, by_hand=True, title="Stretch")
    run, stretch = items(client)
    assert (run["type"], stretch["type"]) == (33, 46) and run["byHand"] and stretch["byHand"]
    assert at(stretch["start"]) == at(run["end"])


def test_only_the_last_four_weeks_and_the_own_workouts(client, user, make_user):  # noqa: F811
    weigh(user)
    done(user, start=T0 - dt.timedelta(days=40))
    assert items(client) == []
    done(user)
    make_user("sam", "secret-pw", "Sam")
    client.post("/api/auth/login", json={"username": "sam", "password": "secret-pw"})
    assert client.get(URL).json()["items"] == []

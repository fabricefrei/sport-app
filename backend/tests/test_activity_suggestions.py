"""Weekly habits seen in the recordings are offered as fixed activities (plain counting, no AI)."""
import datetime as dt

import pytest
from sqlalchemy import select

from app.services import clock

TODAY = dt.date(2026, 12, 22)  # a Tuesday


@pytest.fixture
def me(client, make_user, monkeypatch):
    monkeypatch.setattr(clock, "today", lambda: TODAY)
    username, password = make_user()
    assert client.post("/api/auth/login", json={"username": username, "password": password}).status_code == 200
    client.username = username
    return client


def record(me, sport, days, minutes=90, hour=10, source="garmin", kind="other"):
    from app.db import SessionLocal
    from app.models import Activity, User
    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.username == me.username))
        for i, day in enumerate(days):
            db.add(Activity(user_id=user.id, kind=kind, title=f"Basel {sport}", start=clock.at(day, hour, 4 + i % 3), minutes=minutes + i,
                            metrics={"sport": sport}, source=source, external_id=f"{sport}-{day}"))
        db.commit()


def weeks_back(first, *back):
    return [first - dt.timedelta(weeks=n) for n in back]


def test_the_same_sport_on_the_same_weekday_is_suggested_until_it_is_kept(me):
    assert me.get("/api/activities/suggestions").json() == []
    saturday = TODAY - dt.timedelta(days=3)
    record(me, "volleyball", weeks_back(saturday, 0, 1, 2, 3))
    record(me, "yoga", weeks_back(saturday - dt.timedelta(days=1), 0, 2, 4), minutes=60, hour=18)
    record(me, "hiking", weeks_back(saturday + dt.timedelta(days=1), 0, 1))  # twice is no habit
    record(me, "tennis", weeks_back(saturday, 4, 5, 6))  # over since a month
    got = me.get("/api/activities/suggestions").json()
    assert [(s["title"], s["day"], s["time"], s["minutes"], s["seen"]) for s in got] == [
        ("Volleyball", "Sat", "10:00", 90, "4 Saturdays in a row"), ("Yoga", "Fri", "18:00", 60, "3 of the last 8 Fridays")]
    body = {k: got[0][k] for k in ("title", "day", "time", "minutes")} | {"repeat": "weekly", "intensity": "moderate"}
    assert me.post("/api/profile/own-activities", json=body).status_code == 200
    assert [s["title"] for s in me.get("/api/activities/suggestions").json()] == ["Yoga"]


def test_what_was_logged_by_hand_or_in_the_gym_is_no_suggestion(me):
    saturday = TODAY - dt.timedelta(days=3)
    record(me, "running", weeks_back(saturday, 0, 1, 2), source="manual")
    record(me, "strength_training", weeks_back(saturday, 0, 1, 2), kind="strength")
    assert me.get("/api/activities/suggestions").json() == []

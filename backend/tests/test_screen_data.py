"""What the screens show after the 2026-12-18 review: one week count, the as-planned mark, moved sessions, the
program's goals on Progress, own activities in the history."""
import pytest
from sqlalchemy import select


@pytest.fixture
def demo(client, make_user, monkeypatch):
    """The test week (tests/fixtures) with today pinned to its Saturday."""
    from app.db import SessionLocal
    from app.models import User
    from tests.fixtures.training_week import fill_week, pin_today

    pin_today(monkeypatch)
    username, password = make_user()
    with SessionLocal() as db:
        fill_week(db, db.scalar(select(User).where(User.username == username)))
    assert client.post("/api/auth/login", json={"username": username, "password": password}).status_code == 200
    return client


def test_week_count_is_one_number_for_every_screen(demo):
    week = demo.get("/api/plan/week").json()
    items = [s for d in week["days"] for s in d["sessions"]]
    counted = [s for s in items if s["status"] != "skipped"]  # a moved session counts once, on its new day
    assert week["count"] == {"done": sum(s["status"] == "done" for s in counted), "total": len(counted)}
    assert any(s["kind"] == "mobility" for s in counted) and any(s.get("fixed") for s in counted)


def test_moved_session_names_its_new_day(demo):
    week = demo.get("/api/plan/week").json()
    moved = [s for d in week["days"] for s in d["sessions"] if s["status"] == "skipped"]
    assert moved and all(s["movedTo"] == "Sat" for s in moved)


def test_finished_sessions_say_how_close_they_came_to_the_plan(demo):
    week = demo.get("/api/plan/week").json()
    fits = {s["title"]: s.get("fit") for d in week["days"] for s in d["sessions"] if s["status"] == "done"}
    assert set(fits.values()) - {None} <= {"as planned", "shorter", "longer"}
    assert any(fits.values())


def test_progress_shows_the_programs_goals_with_where_you_stand(demo):
    goals = demo.get("/api/progress/goals").json()["programGoals"]
    by_track = {g["track"]: g for g in goals}
    # The test program's goals carry no track: VO2max and the squat are read from their words.
    assert by_track["vo2max"]["now"].endswith("ml/kg/min")
    assert "kg ×" in by_track["exercise"]["now"]


def test_goal_track_from_the_coach_wins_over_its_words():
    from app.services.progress import _track_of

    assert _track_of({"goal": "Raise VO2max", "track": "ftp"}, {}) == ("ftp", "")
    assert _track_of({"goal": "Keep the squat", "measure": "4 × 6"}, {"squat": "Back squat"}) == ("exercise", "squat")
    assert _track_of({"goal": "Feel fresh", "measure": ""}, {"squat": "Back squat"}) == ("", "")


def test_history_lists_own_classes_on_days_already_past(demo):
    weeks = demo.get("/api/activities/weeks").json()
    titles = [it["title"] for it in weeks[0]["items"]]
    assert "Dance class" in titles and "Volleyball" in titles


def test_days_off_work_with_a_gym_day_that_lists_no_exercises(demo):
    next_week = [d["iso"] for d in demo.get("/api/plan/week?offset=1").json()["days"]]
    r = demo.post("/api/plan/days-off", json={"first": next_week[0], "last": next_week[5], "allow": "nothing", "dry": True})
    assert r.status_code == 200 and r.json()["changes"]

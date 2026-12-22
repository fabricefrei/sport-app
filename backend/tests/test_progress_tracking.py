"""Progress tracking: each lift's estimated max per session with trend, best and stall; measurable program goals;
planned against done per week; the same numbers for the coach and MCP; the coach's weekly check."""
import datetime as dt

import pytest
from sqlalchemy import select

from app.models import CoachMessage, PlannedSession, Program, SetLog, User
from app.services import clock, progress, strength_progress
from tests.test_read_endpoints import demo  # noqa: F401

SUNDAY_EVENING = dt.datetime(2027, 3, 7, 19, 0)  # a Sunday


@pytest.fixture
def fresh(client, make_user, monkeypatch):
    """A logged-in user with nothing, on a fixed Sunday evening."""
    now = clock.at(SUNDAY_EVENING.date(), SUNDAY_EVENING.hour)
    monkeypatch.setattr(clock, "now", lambda: now)
    username, password = make_user()
    client.post("/api/auth/login", json={"username": username, "password": password})
    from app.db import SessionLocal
    with SessionLocal() as db:
        return db.scalar(select(User).where(User.username == username)).id


def _gym(user_id, day, slug, sets, first=False, n=0):
    """One done gym session on that day with the given (weight, reps) sets of one exercise."""
    from app.db import SessionLocal
    from app.models import Exercise
    with SessionLocal() as db:
        if db.get(Exercise, slug) is None:
            db.add(Exercise(slug=slug, name="Barbell squat", source="sample", primary_muscles=["quadriceps"]))
            db.flush()
        s = PlannedSession(user_id=user_id, slug=f"g-{slug}-{day.isoformat()}-{n}", date=day, kind="strength",
                           title="Gym", minutes=45, status="done", summary="",
                           content={"exercises": [{"id": slug, "sets": len(sets), **({"first": True} if first else {})}]})
        db.add(s)
        db.flush()
        for i, (w, r) in enumerate(sets, 1):
            db.add(SetLog(user_id=user_id, session_id=s.id, planned_exercise_slug=slug, exercise_slug=slug,
                          set_number=i, weight=w, reps=r, done_at=clock.at(day, 18, i)))
        db.commit()


def _user(db, user_id):
    return db.get(User, user_id)


def test_epley_and_the_cap():
    assert strength_progress.e1rm(100, 1) == 100
    assert strength_progress.e1rm(100, 6) == 120
    assert strength_progress.e1rm(100, 30) == strength_progress.e1rm(100, 15) == 150


def test_a_finding_session_is_shown_but_never_the_baseline(fresh):
    from app.db import SessionLocal
    today = clock.today()
    _gym(fresh, today - dt.timedelta(days=21), "barbell-squat", [(40, 8)], first=True)  # careful first try
    for k, w in enumerate((80, 82.5, 85)):
        _gym(fresh, today - dt.timedelta(days=14 - 7 * k), "barbell-squat", [(w, 6), (w, 6)])
    with SessionLocal() as db:
        rows = strength_progress.points(db, _user(db, fresh), today - dt.timedelta(weeks=12))["barbell-squat"]
        t = strength_progress.trend(rows)
    assert [r["finding"] for r in rows] == [True, False, False, False]
    assert t["change_kg"] == round(85 * 1.2 - 80 * 1.2, 1)  # from the first real session, not the 40 kg try
    assert t["status"] == "rising" and t["kg_per_week"] > 0 and t["best"] == 102.0


def test_three_sessions_without_a_new_best_is_a_stall_and_a_clear_drop_is_falling():
    def rows(values):
        d0 = dt.date(2027, 1, 4)
        return [{"date": d0 + dt.timedelta(weeks=i), "value": v, "top": v, "reps": 1, "finding": False}
                for i, v in enumerate(values)]
    assert strength_progress.trend(rows([100, 102, 102, 101, 102]))["status"] == "stalled"
    assert strength_progress.trend(rows([100, 104, 100, 96, 94]))["status"] == "falling"
    assert strength_progress.trend(rows([100, 101, 102, 104]))["status"] == "rising"
    assert strength_progress.trend(rows([100, 102]))["status"] == "new"


def test_goal_status_against_the_time_passed():
    s = progress.goal_status
    assert s(46, 44, 46, 0.5)["status"] == "reached"
    assert s(45, 44, 46, 0.5) == {"pct": 50, "expected": 50, "status": "on_track"}
    assert s(44.2, 44, 46, 0.8)["status"] == "behind"
    assert s(78, 80, 76, 0.5)["pct"] == 50  # a goal that goes down (body weight) works the same way
    assert s(99, 100, 100, 0.5)["status"] == "reached"  # keep: within 2 %
    assert s(95, 100, 100, 0.5)["status"] == "behind"
    assert s(None, 44, 46, 0.5)["status"] == "no_data" and s(45, None, None, 0.5)["status"] == "no_target"


def test_program_goals_measure_a_lift_by_its_estimated_max(fresh, client):
    from app.db import SessionLocal
    today = clock.today()
    monday = clock.monday(today) - dt.timedelta(weeks=2)
    _gym(fresh, monday - dt.timedelta(days=3), "barbell-squat", [(80, 6)])  # before the program: its start
    _gym(fresh, monday + dt.timedelta(days=2), "barbell-squat", [(82.5, 6)])
    _gym(fresh, monday + dt.timedelta(days=9), "barbell-squat", [(85, 6)])
    with SessionLocal() as db:
        db.add(Program(user_id=fresh, status="active", name="Block", starts_on=monday, weeks=6, targets={}, data={
            "goals": [{"goal": "Stronger squat", "measure": "", "track": "exercise", "exercise": "barbell-squat", "target": 108},
                      {"goal": "Raise VO2max", "measure": "VO2max from 44 to 46"}],
            "workouts": [{"day": "mon", "kind": "strength", "title": "Gym", "minutes": 45,
                          "exercises": [{"exercise": "barbell-squat", "sets": 3, "reps": 6}]}]}))
        db.commit()
    goals = {g["goal"]: g for g in client.get("/api/progress/goals").json()["programGoals"]}
    squat = goals["Stronger squat"]
    assert squat["start"] == 96.0 and squat["value"] == 102.0 and squat["target"] == 108
    assert squat["pct"] == 50 and squat["status"] == "on_track" and "kg ×" in squat["now"]
    vo2 = goals["Raise VO2max"]  # the numbers of an older program's words, no measurement yet
    assert vo2["target"] == 46 and vo2["status"] == "no_data"
    # the strength index counts the program's lifts from its start; the coach gets the same numbers
    with SessionLocal() as db:
        idx = strength_progress.index(db, _user(db, fresh))
        summary = progress.summary(db, _user(db, fresh))
    assert idx["program"] and idx["value"] == round(100 * 102 / 99, 1)
    assert summary["goals"][0]["pct"] == 50 and summary["lifts"][0]["exercise"] == "barbell-squat"
    assert summary["strength_index"]["of"] == "program lifts"


def test_consistency_counts_weeks_in_a_row(fresh):
    from app.db import SessionLocal
    today = clock.today()
    with SessionLocal() as db:
        for w in range(1, 4):  # three full weeks before this one, the oldest with only half done
            monday = clock.monday(today) - dt.timedelta(weeks=w)
            for d in range(4):
                db.add(PlannedSession(user_id=fresh, slug=f"c-{w}-{d}", date=monday + dt.timedelta(days=d),
                                      kind="endurance", title="Ride", minutes=40, summary="", content={},
                                      status="done" if w < 3 or d < 2 else "skipped"))
        db.commit()
        out = progress.consistency(db, _user(db, fresh))
    assert out["streak"] == 2
    assert [w["done"] for w in out["weeks"][-4:-1]] == [2, 4, 4]


def test_get_progress_is_a_chat_and_mcp_tool():
    from app.mcp.server import READ_ONLY, TOOL_NAMES
    assert "get_progress" in TOOL_NAMES and "get_progress" in READ_ONLY


def test_the_coach_sees_progress_in_its_context(demo):
    sent = str(demo.get("/api/coach/view").json())
    assert "Progress: the program's goals" in sent


def test_the_weekly_check_is_written_once_a_week(fresh, client, monkeypatch):
    from app.db import SessionLocal
    from app.models import AiCall
    from app.services import coach_ai
    from tests.ai.conftest import FakeProvider
    today = clock.today()
    _gym(fresh, today - dt.timedelta(days=2), "barbell-squat", [(80, 6)])
    fake = FakeProvider(["Here is your week:\n- Four of four sessions done.\n- Squat up 2.5 kg.\n- Next: same plan."])
    monkeypatch.setattr(coach_ai, "make_provider", lambda db, u, timeout: fake)
    with SessionLocal() as db:
        assert coach_ai.review_week(clock.now()) == clock.monday(today)
        assert coach_ai.weekly_review(db, _user(db, fresh)) is True
        assert coach_ai.weekly_review(db, _user(db, fresh)) is False  # once a week
        sent = db.scalar(select(AiCall).where(AiCall.user_id == fresh, AiCall.purpose == "weekly_review")).sent_summary
    assert '"progress"' in sent
    review = client.get("/api/progress").json()["review"]
    assert review["points"] == ["Four of four sessions done.", "Squat up 2.5 kg.", "Next: same plan."]
    assert review["date"].startswith("Weekly check")
    assert all(m["text"] != "- Four of four sessions done." for m in client.get("/api/coach/messages").json())


def test_no_weekly_check_without_ai_or_without_a_week(fresh, monkeypatch):
    from app.db import SessionLocal
    from app.services import coach_ai
    with SessionLocal() as db:
        assert coach_ai.weekly_review(db, _user(db, fresh)) is False  # nothing planned or done
        assert db.scalar(select(CoachMessage).where(CoachMessage.user_id == fresh)) is None
    monkeypatch.setattr(coach_ai, "ai_on", lambda db, u: False)
    _gym(fresh, clock.today(), "barbell-squat", [(80, 6)])
    with SessionLocal() as db:
        assert coach_ai.weekly_review(db, _user(db, fresh)) is False


def test_progress_lines_and_week_bars(fresh, client):
    today = clock.today()
    for i, kg in enumerate((100, 102.5, 105)):
        _gym(fresh, today - dt.timedelta(days=21 - 7 * i), "barbell-squat", [(kg, 5)])
    data = client.get("/api/progress/goals").json()
    lift = data["lifts"][0]
    assert lift["name"] == "Barbell squat" and [p["value"] for p in lift["points"]] == [116.7, 119.6, 122.5]
    strength = next(g for g in data["goals"] if g["id"] == "strength")
    assert strength["points"][0]["value"] == 100 and strength["points"][-1]["value"] == 105
    assert len(data["weeks"]) == 8 and data["weeks"][-2] == {"label": data["weeks"][-2]["label"], "planned": 1, "done": 1}

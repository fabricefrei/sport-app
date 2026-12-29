"""The program: several weeks agreed with the coach, every week filled from it without an AI call, changed only
through a confirm-first card, reviewed at the end (fake provider, no network)."""
import datetime as dt
import json

from sqlalchemy import select

from app.services import clock, planning, programs
from tests.ai.conftest import call
from tests.test_planning import fresh, good, monday, prog, sessions, setup, use, week, gym, ex  # noqa: F401


def user_of(db):
    from app.models import User
    return db.scalars(select(User).order_by(User.id.desc())).first()


def make(fresh, use, monday, **extra):
    setup(fresh)
    fake = use([[call("propose_program", prog(good(monday), **extra))]])
    fresh.post("/api/plan/generate", json={})
    assert fresh.get("/api/plan/job").json()["status"] == "done"
    return fake


def test_the_program_screen_shows_why_goals_split_and_every_workout(fresh, use, monday):
    assert fresh.get("/api/program").json() == {"program": None}
    make(fresh, use, monday)
    p = fresh.get("/api/program").json()["program"]
    assert p["name"] == "Base and VO2max" and p["week"] == 1 and p["weeks"] == 6 and not p["ended"]
    assert p["goals"] == [{"goal": "Raise VO2max", "measure": "VO2max +2"}] and p["split"] == "2 gym days + 2 endurance"
    days = {d["day"]: d["workouts"] for d in p["days"]}
    assert [w["title"] for w in days["Mon"]] == ["Full body A"] and days["Wed"] == []
    squat = days["Mon"][0]["exercises"][0]
    assert squat["id"] == "barbell-squat" and squat["dose"] == "3 × 6" and squat["weight"] == "find your weight"
    assert days["Tue"][0]["steps"][1]["zone"] == 5
    assert p["endsOn"] == (monday + dt.timedelta(weeks=6, days=-1)).isoformat()
    # the coach sees which program and week it is in every call
    ctx = json.loads(fresh.get("/api/coach/view").json()["sample"])
    assert ctx["program"]["week"] == "1 of 6" and "mon: Full body A" in ctx["program"]["workouts"]


def test_the_chat_changes_the_program_only_after_apply(fresh, use, monday):
    make(fresh, use, monday)
    new = prog(week(monday, mon=[gym("Upper body", [ex("bench-press"), ex("pull-ups")])], thu=[gym()]),
               name="Strength block", weeks=4, confirm=False)
    fake = use([[call("get_program", {})], [call("propose_program", new, "c2")], "Here is a strength block."])
    r = fresh.post("/api/coach/messages", json={"text": "I want a strength block now"}).json()
    assert r["program"]["name"] == "Strength block" and r["program"]["weeks"] == 4
    assert [d["day"] for d in r["program"]["days"]] == ["Mon", "Thu"]
    got = json.loads(fake.calls[1]["messages"][-1].tool_results[0].content)
    assert got["program"]["name"] == "Base and VO2max" and got["week"] == 1
    assert fresh.get("/api/program").json()["program"]["name"] == "Base and VO2max"  # nothing changed yet
    assert fresh.get("/api/coach/messages").json()[-1]["program"]["name"] == "Strength block"  # the card stays
    assert fresh.post("/api/coach/proposal/confirm", json={"apply": True}).json()["ok"]
    assert fresh.get("/api/program").json()["program"]["name"] == "Strength block"
    assert [s["title"] for s in sessions(fresh)] == ["Upper body", "Full body A"]  # this week follows it at once


def test_an_adjustment_changes_one_week_and_the_next_follows_the_program_again(fresh, use, monday):
    make(fresh, use, monday)
    change = week(monday, tue=[]) | {"confirm": False, "left_out": [
        {"workout": "VO2max intervals", "why": "Saturday has the same intervals."}]}
    change["days"] = [d for d in change["days"] if d["date"] == (monday + dt.timedelta(days=1)).isoformat()]
    use([[call("propose_week_plan", change)], "Tuesday is free for your trip."])
    fresh.post("/api/coach/messages", json={"text": "I travel on Tuesday"})
    fresh.post("/api/coach/proposal/confirm", json={"apply": True})
    assert [s["title"] for s in sessions(fresh)].count("VO2max intervals") == 1
    fresh.post("/api/plan/generate", json={"week": "next"})
    assert [s["title"] for s in sessions(fresh, 1)].count("VO2max intervals") == 2
    assert fresh.get("/api/program").json()["program"]["name"] == "Base and VO2max"


def test_the_worker_fills_weeks_without_ai_and_reviews_once_at_the_end(fresh, use, monday, monkeypatch):
    from app.db import SessionLocal

    make(fresh, use, monday, weeks=3)
    with SessionLocal() as db:
        user = user_of(db)
        fake = use([])
        sunday = clock.at(monday + dt.timedelta(days=6), 17)
        assert planning.auto_plan(db, user, sunday) is None and fake.calls == []  # the block is planned already
        from app.models import PlanWeek
        planning.delete_plan(db, user, monday + dt.timedelta(weeks=2))  # e.g. a program from before this change
        assert planning.auto_plan(db, user, sunday) == (monday + dt.timedelta(weeks=2)).isoformat() and fake.calls == []
        assert db.scalar(select(PlanWeek).where(PlanWeek.user_id == user.id,
                                                PlanWeek.week_start == monday + dt.timedelta(weeks=2)))

        end = monday + dt.timedelta(weeks=3)  # the first day after the program
        monkeypatch.setattr(clock, "today", lambda: end)
        nxt = prog(week(end, mon=[gym()], thu=[gym("Full body B")]), name="Block 2", weeks=6, confirm=False)
        fake = use([[call("propose_program", nxt)], "Your VO2max rose; block 2 adds a second gym day."])
        assert planning.auto_plan(db, user, clock.at(end, 12)) == end.isoformat()
        assert len(fake.calls) == 2 and "previous_program" in fake.calls[0]["messages"][-1].text
        assert "how_it_went" in fake.calls[0]["messages"][-1].text
        # the old program keeps going until the user applies the new one
        assert programs.active(db, user).name == "Base and VO2max" and programs.pending(db, user) is not None
        fake = use([])
        assert planning.auto_plan(db, user, clock.at(end, 18)) is None and fake.calls == []  # reviewed only once
    view = fresh.get("/api/program").json()["program"]
    assert view["ended"] and view["reviewPending"] and view["week"] == 4
    assert fresh.get("/api/coach/messages").json()[-1]["program"]["name"] == "Block 2"
    assert fresh.post("/api/coach/proposal/confirm", json={"apply": True}).json()["ok"]
    assert fresh.get("/api/program").json()["program"]["name"] == "Block 2"


def test_a_new_approach_means_a_new_program(fresh, use, monday):
    fake = make(fresh, use, monday)
    from app.db import SessionLocal
    from app.models import Profile
    with SessionLocal() as db:
        p = db.scalar(select(Profile).where(Profile.user_id == user_of(db).id))
        p.approach = {"week": [], "accepted_at": (clock.now() + dt.timedelta(minutes=1)).isoformat()}
        db.commit()
    fake = use([[call("propose_program", prog(good(monday), name="New block"))]])
    fresh.post("/api/plan/generate", json={})
    assert len(fake.calls) == 1 and fresh.get("/api/program").json()["program"]["name"] == "New block"


def test_start_over_removes_the_program(fresh, use, monday):
    make(fresh, use, monday)
    from app.db import SessionLocal
    from app.services.start_over import clear_user_data
    with SessionLocal() as db:
        clear_user_data(db, user_of(db))
    assert fresh.get("/api/program").json() == {"program": None}


def test_the_whole_block_is_planned_up_front(fresh, use, monday):
    make(fresh, use, monday)
    for n in range(6):  # every week of the 6-week program, without another AI call
        assert [s["title"] for s in sessions(fresh, n)].count("Full body A") == 1, n
    w = fresh.get("/api/plan/week?offset=2").json()
    assert w["ahead"] == 5 and w["block"]["week"] == 3 and w["block"]["weeks"] == 6
    assert w["block"]["done"] == 0 and w["block"]["current"] == 1
    assert fresh.get("/api/plan/week?offset=6").json()["block"]["past"]  # it would repeat there


def test_the_week_says_how_far_back_there_are_workouts(fresh, use, monday, monkeypatch):
    assert fresh.get("/api/plan/week").json()["behind"] == 0  # nothing yet
    make(fresh, use, monday)
    assert fresh.get("/api/plan/week").json()["behind"] == 0
    monkeypatch.setattr(clock, "today", lambda: monday + dt.timedelta(weeks=2, days=3))
    assert fresh.get("/api/plan/week").json()["behind"] == 2
    assert fresh.get("/api/plan/week?offset=-1").json()["behind"] == 2  # the same from every week


def test_later_weeks_take_the_logged_weight_and_the_coachs_target(fresh, use, monday):
    make(fresh, use, monday)
    first = next(s for s in sessions(fresh) if s["title"] == "Full body A")
    later = next(s for s in sessions(fresh, 3) if s["title"] == "Full body A")

    def squat(slug):
        return next(x for x in fresh.get(f"/api/sessions/{slug}").json()["exercises"] if x["id"] == "barbell-squat")

    assert squat(later["id"]).get("first")
    use([])  # the coach is not reachable: the logged weight still reaches the later weeks
    for i in (1, 2, 3):
        fresh.post(f"/api/sessions/{first['id']}/sets", json={"exercise": "barbell-squat", "set": i, "weight": 60, "reps": 6})
    assert fresh.post(f"/api/sessions/{first['id']}/finish", json={}).status_code == 200
    got = squat(later["id"])
    assert not got.get("first") and got["weight"] == 60

    from app.db import SessionLocal
    with SessionLocal() as db:
        user = user_of(db)
        programs.set_target(db, user, "barbell-squat", 62.5, 6, "All sets were solid.")
        db.commit()
        assert programs.refresh_weights(db, user) >= 1
    assert squat(later["id"])["weight"] == 62.5



def test_refilling_a_day_does_not_add_a_session_already_done_there_again(fresh, use, monday, monkeypatch):
    """Dirk ticked off Tuesday's stretch, the day was refilled from the program and showed it twice."""
    from app.db import SessionLocal

    make(fresh, use, monday)
    tuesday = monday + dt.timedelta(days=1)
    monkeypatch.setattr(clock, "today", lambda: tuesday)
    monkeypatch.setattr(clock, "now", lambda: clock.at(tuesday, 12))  # ticked off on a Monday it would move there
    run = next(s for s in sessions(fresh) if s["title"] == "VO2max intervals")
    assert fresh.post(f"/api/workouts/{run['id']}/done", json={"minutes": 40}).status_code == 200
    with SessionLocal() as db:
        user = user_of(db)
        programs.fill_week(db, user, programs.active(db, user), monday, tuesday)
    days = fresh.get("/api/plan/week").json()["days"]
    tue = next(d for d in days if d["id"] == "tue")["sessions"]
    assert [(s["title"], s["status"]) for s in tue] == [("VO2max intervals", "done")]


def test_the_migration_removes_copies_made_before_the_fix(fresh, use, monday, monkeypatch):
    import importlib.util
    from pathlib import Path

    from sqlalchemy import text

    from app.db import SessionLocal
    from app.models import PlannedSession

    make(fresh, use, monday)
    tuesday = monday + dt.timedelta(days=1)
    monkeypatch.setattr(clock, "today", lambda: tuesday)
    run = next(s for s in sessions(fresh) if s["title"] == "VO2max intervals")
    fresh.post(f"/api/workouts/{run['id']}/done", json={"minutes": 40})
    with SessionLocal() as db:
        done = db.scalar(select(PlannedSession).where(PlannedSession.slug == run["id"]))
        copy = PlannedSession(user_id=done.user_id, week_id=done.week_id, slug=done.slug + "-copy", date=done.date,
                              kind=done.kind, title=done.title, minutes=done.minutes, content=done.content)
        db.add(copy)
        db.commit()
        path = Path(__file__).parents[1] / "migrations/versions/0015_drop_doubled_sessions.py"
        spec = importlib.util.spec_from_file_location("m0015", path)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        before = db.scalar(text("SELECT count(*) FROM planned_sessions"))
        db.execute(text(mod.SQL))
        db.commit()
        assert db.scalar(text("SELECT count(*) FROM planned_sessions")) == before - 1
        assert db.get(PlannedSession, done.id) is not None
        assert db.scalar(select(PlannedSession).where(PlannedSession.slug == run["id"] + "-copy")) is None


def test_a_program_with_shorter_holds_from_before_still_fills_its_weeks(fresh, use, monday):
    """A hold takes 5 s at least since 2026-12-25; a program written before may ask for less."""
    from copy import deepcopy

    from app.db import SessionLocal
    make(fresh, use, monday)
    with SessionLocal() as db:
        p = programs.active(db, user_of(db))
        data = deepcopy(p.data)
        next(w for w in data["workouts"] if w["kind"] == "strength")["exercises"].append(
            {"exercise": "plank", "sets": 3, "hold_seconds": 3, "why": "Core"})
        args = programs.week_args(data, monday)
    assert [x.hold_seconds for d in args.days for s in d.sessions for x in s.exercises or [] if x.exercise == "plank"][-1] == 5

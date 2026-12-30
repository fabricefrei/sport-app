"""Progress › Sets this week: the target is the week's own plan, the lower back counts as core, and the coach
sees the same numbers as the user."""
import datetime as dt
import re
from pathlib import Path

from sqlalchemy import select

from app.models import Exercise, PlannedSession, SetLog, User
from app.services import clock, progress
from tests.test_read_endpoints import demo  # noqa: F401


def _user(db):
    return db.scalar(select(User).where(User.username == "alex"))


def test_the_box_starts_at_the_sets_the_week_plans(demo):
    from app.db import SessionLocal
    from app.services.planning import _sets_by_group

    muscles = demo.get("/api/progress/goals").json()["muscles"]
    with SessionLocal() as db:
        user = _user(db)
        monday = clock.monday(clock.today())
        rows = db.scalars(select(PlannedSession).where(PlannedSession.user_id == user.id, PlannedSession.date >= monday,
                                                       PlannedSession.date < monday + dt.timedelta(days=7),
                                                       PlannedSession.status.not_in(("moved", "skipped"))))
        planned = _sets_by_group(db, [{"kind": s.kind, "content": s.content or {}} for s in rows])
        done = progress.sets_per_group(db, user, monday)
    assert muscles and {m["label"] for m in muscles} == {g for g in planned if planned[g]} | {g for g in done if done[g]}
    for m in muscles:
        assert m["planned"] == m["min"] == planned.get(m["label"], 0) and m["sets"] == done.get(m["label"], 0)
        if m["planned"]:
            assert m["max"] == m["min"] + progress.headroom(m["min"])
    # the coach (chat and MCP) gets the same numbers
    assert "against the target shown in Progress" in str(demo.get("/api/coach/view").json())


def test_a_week_without_a_plan_keeps_the_general_ranges(demo):
    from app.db import SessionLocal

    with SessionLocal() as db:
        user = _user(db)
        later = clock.monday(clock.today()) + dt.timedelta(days=7 * 20)
        targets = progress.week_targets(db, user, later)
    assert targets and all("planned" not in t for t in targets)


def test_back_extensions_count_as_core(demo):
    from app.db import SessionLocal

    with SessionLocal() as db:
        user = _user(db)
        from app.services.library import load_library
        load_library(db)
        ext = db.scalar(select(Exercise).where(Exercise.slug == "hyperextensions"))
        assert ext is not None and "lower back" in [m.lower() for m in ext.primary_muscles]
        monday = clock.monday(clock.today())
        before = progress.sets_per_group(db, user, monday).get("Core", 0)
        session = db.scalar(select(PlannedSession).where(PlannedSession.user_id == user.id,
                                                         PlannedSession.kind == "strength"))
        for i in range(3):
            db.add(SetLog(user_id=user.id, session_id=session.id, exercise_slug="hyperextensions",
                          planned_exercise_slug="hyperextensions", set_number=i + 1, reps=12, weight=0,
                          done_at=clock.at(monday, 10)))
        db.commit()
        assert progress.sets_per_group(db, user, monday)["Core"] == before + 3


def test_every_muscle_counts_but_the_small_ones_get_no_target(demo):
    """The owner, 2026-12-30: calf raises were logged and the calves stayed grey. The plan must not grow by them."""
    from app.db import SessionLocal
    from app.services import coach, planning
    from app.services.library import MUSCLES, load_library

    # every muscle of the library belongs to a group, here and on the map of the phone
    groups = progress.MUSCLE_GROUPS | progress.COUNTED_ONLY
    assert set(MUSCLES) <= set(groups) and not set(planning.GROUPS) & set(progress.COUNTED_ONLY.values())
    script = (Path(__file__).resolve().parents[2] / "frontend/js/components/named-map.js").read_text(encoding="utf-8")
    table = re.search(r"const GROUPS = \{(.*?)\n\};", script, re.S).group(1)
    drawn = {m: a or b for a, b, muscles in re.findall(r"(?:'([^']+)'|(\w+)): \[([^\]]*)\]", table)
             for m in re.findall(r"'([^']+)'", muscles)}
    assert drawn == {m: groups[m] for m in MUSCLES}

    with SessionLocal() as db:
        user = _user(db)
        load_library(db)
        monday = clock.monday(clock.today())
        calf = db.scalars(select(Exercise).where(Exercise.kind == "strength")).all()
        calf = next(e for e in calf if e.primary_muscles == ["calves"])
        before = progress.week_targets(db, user, monday)
        assert "Calves" not in {t["label"] for t in before}
        session = db.scalar(select(PlannedSession).where(PlannedSession.user_id == user.id, PlannedSession.kind == "strength"))
        assert not planning._sets_by_group(db, [{"kind": "strength", "content": {"exercises": [{"id": calf.slug, "sets": 3}]}}])
        for i in range(3):
            db.add(SetLog(user_id=user.id, session_id=session.id, exercise_slug=calf.slug, planned_exercise_slug=calf.slug,
                          set_number=i + 1, reps=12, weight=40, done_at=clock.at(monday, 10)))
        db.commit()
        assert progress.week_targets(db, user, monday) == [*before, {"label": "Calves", "sets": 3, "min": 0, "max": 0}]
        context = coach.raw_context(db, user)
        assert context["weekly_sets"]["Calves"] == 3
        assert "Calves" not in {t["group"] for t in context["weekly_set_targets"]}
    shown = demo.get("/api/progress/goals").json()["muscles"]
    assert shown[-1] == {"label": "Calves", "sets": 3, "min": 0, "max": 0}

"""The library's muscle lists for common lifts: corrected by hand where the sources are thin
(data/seed/muscle-overrides.json, applied by scripts/build_exercise_library.py)."""
import json

import pytest

from app.services.library import LIBRARY_FILE
from tests.test_planning import fresh, monday, use  # noqa: F401

OVERRIDES = LIBRARY_FILE.with_name("muscle-overrides.json")


def _library() -> dict[str, dict]:
    return {r["slug"]: r for r in json.loads(LIBRARY_FILE.read_text(encoding="utf-8"))}


def test_corrections_are_in_the_library_file():
    fixes, lib = json.loads(OVERRIDES.read_text(encoding="utf-8")), _library()
    for slug, group in fixes["exercises"].items():
        assert lib[slug]["primary"] == fixes[group]["primary"], slug
        assert lib[slug]["secondary"] == fixes[group]["secondary"], slug


def test_common_lifts_name_their_main_muscles():
    lib = _library()
    assert {"quadriceps", "glutes"} <= set(lib["barbell-squat"]["primary"])
    assert lib["barbell-squat"]["primary"][0] == "quadriceps"  # swaps look for the same first muscle
    assert "glutes" in lib["barbell-dead-lifts"]["primary"]
    assert "glutes" in lib["romanian-dead-lift"]["primary"]
    assert lib["barbell-lunges"]["primary"][0] == "quadriceps"
    assert lib["body-row"]["primary"][0] == "middle back"
    assert lib["hip-adduction"]["primary"] == ["adductors"]
    for r in lib.values():
        assert not set(r["primary"]) & set(r["secondary"]), r["slug"]


def _reset_coach_checks():
    from sqlalchemy import update

    from app.db import SessionLocal
    from app.models import Exercise
    from app.services.library import load_library

    with SessionLocal() as db:
        db.execute(update(Exercise).where(Exercise.muscles_checked == "coach").values(muscles_checked=""))
        db.commit()
        load_library(db)


@pytest.mark.muscle_check
def test_after_a_program_the_coach_checks_each_unchecked_exercise_once(fresh, use, monday):
    from app.db import SessionLocal
    from app.models import AiCall, Exercise
    from app.services import muscle_check
    from tests.ai.conftest import call
    from tests.test_planning import ex, good, gym, prog, setup
    from tests.test_program import user_of

    _reset_coach_checks()
    try:
        plan = good(monday)
        plan["days"][0]["sessions"] = [gym(exercises=[ex("barbell-squat", 3, 6), ex("bench-press"), ex("crunches", reps=15)])]
        program = prog(plan)
        slugs = list(dict.fromkeys(x["exercise"] for w in program["workouts"] for x in w.get("exercises") or []))
        with SessionLocal() as db:
            todo = [s for s in slugs if db.get(Exercise, s).muscles_checked == ""]
        assert "crunches" in todo and "barbell-squat" not in todo  # hand-checked lists are never asked about
        answer = [{"exercise": s, "primary": ["abdominals"], "secondary": ["obliques", "shoulders"]} for s in todo]
        setup(fresh)
        fake = use([[call("propose_program", program)],
                    [call("check_exercise_muscles", {"exercises": [{"exercise": "nope", "primary": ["chest"]}]})],
                    [call("check_exercise_muscles", {"exercises": answer}, "c2")]])
        fresh.post("/api/plan/generate", json={})
        assert fresh.get("/api/plan/job").json()["status"] == "done"
        assert len(fake.calls) == 3 and [t.name for t in fake.calls[1]["tools"]] == ["check_exercise_muscles"]
        request = fake.calls[1]["messages"][0].text
        assert '"crunches"' in request and '"barbell-squat"' not in request and "Health first" not in request  # no profile
        media = fresh.get("/api/exercises/crunches/media").json()
        assert media["primary"] == ["abdominals"] and media["secondary"] == ["obliques", "shoulders"]
        with SessionLocal() as db:
            user = user_of(db)
            assert db.get(Exercise, "crunches").muscles_checked == "coach"
            assert "muscle_check" in {c.purpose for c in db.query(AiCall).filter(AiCall.user_id == user.id)}
            assert muscle_check.check_program(db, user) == 0 and len(fake.calls) == 3  # once per exercise
            from app.services.library import load_library
            load_library(db)  # a restart keeps the coach's lists
            assert db.get(Exercise, "crunches").secondary_muscles == ["obliques", "shoulders"]
    finally:
        _reset_coach_checks()


def test_the_tool_and_the_library_know_the_same_muscles():
    import typing

    from app.ai.tools import Muscle
    from app.services.library import MUSCLES

    assert set(typing.get_args(Muscle)) == set(MUSCLES)
    assert all(m in MUSCLES for r in _library().values() for m in r["primary"] + r["secondary"])

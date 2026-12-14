"""Sets that differ (a top set and back-offs, a pyramid): planned per set by the coach and by the user, carried
into the session screen, the next targets and the program's later weeks."""
import pytest

from app.ai.tools import ToolArgumentError, validate_args
from app.services import planning
from tests.ai.conftest import call
from tests.test_ai_features import add_upcoming_squat_session, finish_with_sets, next_target, use  # noqa: F401
from tests.test_planning import ex, fresh, good, gym, monday, sessions, setup, week  # noqa: F401
from tests.test_read_endpoints import demo  # noqa: F401
from tests.test_session_edit import items


def test_per_set_decides_the_sets_and_the_top_set():
    a = validate_args("set_next_weights", {"exercise": "squat", "weight_kg": 85, "reps": 5, "why": "Top set.",
                                           "per_set": [{"reps": 5, "weight_kg": 85}, {"reps": 8, "weight_kg": 70},
                                                       {"reps": 8}]})
    assert (a.weight_kg, a.reps, [st.weight_kg for st in a.per_set]) == (85, 5, [85, 70, 85])
    w = validate_args("propose_program", {"name": "x", "weeks": 4, "summary": "s", "goals": [{"goal": "g", "measure": "m"}],
                                          "split": "s", "split_reason": "r", "progression": "p", "workouts": [
                                              {"day": "mon", "kind": "strength", "title": "A", "minutes": 40,
                                               "exercises": [{"exercise": "squat", "sets": 2, "reps_per_set": [5, 8, 8],
                                                              "why": "w"}]}]})
    x = w.workouts[0].exercises[0]
    assert (x.sets, x.reps) == (3, 5)
    with pytest.raises(ToolArgumentError):
        validate_args("propose_program", {"name": "x", "weeks": 4, "summary": "s", "goals": [{"goal": "g", "measure": "m"}],
                                          "split": "s", "split_reason": "r", "progression": "p", "workouts": [
                                              {"day": "mon", "kind": "strength", "title": "A", "minutes": 40,
                                               "exercises": [{"exercise": "plank", "sets": 2, "hold_seconds": 30,
                                                              "reps_per_set": [5, 8]}]}]})


def test_helpers_keep_per_set_only_when_the_sets_differ():
    same = planning.with_sets({"id": "squat"}, [{"reps": 5, "weight": 80}] * 3)
    assert same == {"id": "squat", "sets": 3, "reps": 5, "weight": 80}
    mixed = planning.with_sets(same, [{"reps": 5, "weight": 85}, {"reps": 8, "weight": 70}])
    assert (mixed["sets"], mixed["reps"], mixed["weight"]) == (2, 5, 85) and len(mixed["per_set"]) == 2
    assert planning.set_list(same) == [{"reps": 5, "weight": 80}] * 3
    assert planning.apply_target(mixed, {"weight": 87.5, "reps": 5}) == {
        **mixed, "weight": 87.5, "per_set": [{"reps": 5, "weight": 87.5}, {"reps": 8, "weight": 87.5}]}


def test_the_user_plans_each_set_and_the_session_screen_shows_them(demo):
    body = items(demo.get("/api/sessions/gym-full").json())
    sets = [{"reps": 5, "weight": 90}, {"reps": 8, "weight": 75}, {"reps": 8, "weight": 75}]
    body[0] |= {"sets": 3, "per_set": sets}
    r = demo.put("/api/sessions/gym-full/plan", json={"exercises": body})
    assert r.status_code == 200, r.text
    got = r.json()["exercises"][0]
    assert got["targets"] == sets and (got["sets"], got["reps"], got["weight"]) == (3, 5, 90)
    body[0] |= {"per_set": [{"reps": 6, "weight": 80}] * 2}  # all the same again: plain sets
    got = demo.put("/api/sessions/gym-full/plan", json={"exercises": body}).json()["exercises"][0]
    assert "per_set" not in got and got["targets"] == [{"reps": 6, "weight": 80}] * 2


def test_the_coach_sets_a_top_set_and_back_offs_after_a_session(demo, use):
    use([[call("set_next_weights", {"exercise": "squat", "weight_kg": 85, "reps": 5, "why": "Top set, then back-offs.",
                                    "per_set": [{"reps": 5, "weight_kg": 85}, {"reps": 8, "weight_kg": 72.5},
                                                {"reps": 8, "weight_kg": 72.5}]})],
         "Good session."])
    add_upcoming_squat_session()
    assert finish_with_sets(demo).status_code == 200
    t = next_target()
    assert planning.set_list(t) == [{"reps": 5, "weight": 85}, {"reps": 8, "weight": 72.5}, {"reps": 8, "weight": 72.5}]


def test_a_program_with_reps_per_set_plans_each_set(fresh, use, monday):
    plan = good(monday)
    plan["days"][0]["sessions"] = [gym(exercises=[{"exercise": "barbell-squat", "sets": 3, "reps_per_set": [5, 8, 8],
                                                   "why": "Top set and back-offs."}, ex("bench-press")])]
    from tests.test_planning import prog
    setup(fresh)
    use([[call("propose_program", prog(plan))]])
    fresh.post("/api/plan/generate", json={})
    assert fresh.get("/api/plan/job").json()["status"] == "done"
    later = next(s for s in sessions(fresh, 2) if s["title"] == "Full body A")
    sq = next(x for x in fresh.get(f"/api/sessions/{later['id']}").json()["exercises"] if x["id"] == "barbell-squat")
    assert [st["reps"] for st in sq["targets"]] == [5, 8, 8] and sq.get("first")
    p = fresh.get("/api/program").json()["program"]
    assert any(x["dose"] == "3 sets: 5, 8, 8" for d in p["days"] for w in d["workouts"] for x in w.get("exercises", []))

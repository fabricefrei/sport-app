"""Supersets: a mark on neighbours in a gym session and in the program (services/supersets.py). Planned by the coach,
by the user in a session or in the editor, and by the sample plans."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

from app.ai.tools import ToolArgumentError, validate_args
from app.services.supersets import tidy
from tests.ai.conftest import call
from tests.test_done_early import at, find, planned  # noqa: F401
from tests.test_planning import ex, fresh, good, gym, monday, prog, setup, use, week  # noqa: F401
from tests.test_short_week import plan


def marks(items):
    return [x.get("superset") for x in items]


def session_of(c, title, offset=0):
    return c.get(f"/api/sessions/{find(c, title, offset)['id']}").json()


def put(c, s, change, status=200):
    keys = ("id", "sets", "reps", "seconds", "weight", "superset")
    r = c.put(f"/api/sessions/{s['id']}/plan", json={"exercises": change([{k: x.get(k) for k in keys} for x in s["exercises"]])})
    assert r.status_code == status, r.text
    return r.json()


def joined(items, n=2):
    return [x | {"superset": 1 if i < n else None} for i, x in enumerate(items)]


# ---- the mark ----------------------------------------------------------------------------------------------
@pytest.mark.parametrize("before,after", [
    ([1, 1, None, 1, 1], [1, 1, None, 2, 2]),  # two blocks with one number
    ([4, 4, 2, None], [1, 1, None, None]),  # the partner is gone
    ([1, 1, 1, 1, 1], [1, 1, 1, 2, 2]),  # at most three together
    ([1, 2, 1], [None, None, None]),  # not next to each other
])
def test_tidy_leaves_only_marks_that_hold(before, after):
    assert marks(tidy([{"id": str(i), "superset": m} for i, m in enumerate(before)])) == after


def test_stretches_have_none():
    assert marks(tidy([{"id": "a", "superset": 1}, {"id": "b", "superset": 1}], "mobility")) == [None, None]


@pytest.mark.parametrize("given", [[1, None, 1], [1, None, None], [1, 1, 1, 1]])
def test_the_coach_hears_what_is_wrong_with_its_marks(monday, given):
    rows = [ex(f"e{i}") | ({"superset": m} if m else {}) for i, m in enumerate(given)]
    with pytest.raises(ToolArgumentError, match="superset 1"):
        validate_args("propose_program", prog(week(monday, mon=[gym(exercises=rows)])))


# ---- the coach ---------------------------------------------------------------------------------------------
def test_the_coachs_supersets_are_in_the_program_and_every_week(fresh, use, monday, monkeypatch):
    at(monkeypatch, monday)
    setup(fresh)
    rows = [ex("barbell-squat"), ex("bench-press") | {"superset": 1}, ex("plank", hold=40) | {"superset": 1}]
    plan(fresh, use, week(monday, tue=[gym("Short", rows)]))
    for n in (0, 2):
        assert marks(session_of(fresh, "Short", n)["exercises"]) == [None, 1, 1]
    p = fresh.get("/api/program").json()["program"]
    assert marks(next(w for d in p["days"] for w in d["workouts"])["exercises"]) == [None, 1, 1]
    assert marks(fresh.get("/api/program/draft").json()["program"]["workouts"][0]["exercises"]) == [None, 1, 1]


def test_a_superset_needs_the_same_sets_in_each(fresh, use, monday):
    setup(fresh)
    uneven = prog(week(monday, mon=[gym(exercises=[ex("barbell-squat", 4) | {"superset": 1}, ex("bench-press", 3) | {"superset": 1}])]))
    even = prog(week(monday, mon=[gym(exercises=[ex("barbell-squat", 3) | {"superset": 1}, ex("bench-press", 3) | {"superset": 1}])]))
    provider = use([[call("propose_program", uneven)], [call("propose_program", even)]])
    fresh.post("/api/plan/generate", json={})
    assert fresh.get("/api/plan/job").json()["status"] == "done"
    assert "same number of sets" in str(provider.calls[1])


# ---- by hand -----------------------------------------------------------------------------------------------
def test_made_in_a_session_and_taken_over_for_every_week(planned):
    s = session_of(planned, "Legs")
    changed = put(planned, s, joined)
    assert marks(changed["exercises"]) == [1, 1] and changed["everyWeek"] is True
    assert marks(session_of(planned, "Legs", 1)["exercises"]) == [None, None]
    assert planned.post(f"/api/sessions/{s['id']}/every-week", json={}).status_code == 200
    later = session_of(planned, "Legs", 1)["exercises"]
    assert marks(later) == [1, 1] and [x["sets"] for x in later] == [3, 3]
    assert marks(planned.get("/api/program").json()["program"]["days"][1]["workouts"][0]["exercises"]) == [1, 1]


def test_the_program_takes_over_the_shorter_time_too(planned):
    s = session_of(planned, "Legs")
    items = joined([{k: x.get(k) for k in ("id", "sets", "reps", "seconds", "weight")} for x in s["exercises"]])
    r = planned.put(f"/api/sessions/{s['id']}/plan", json={"exercises": items, "minutes": s["minutes"] - 5})
    assert r.status_code == 200, r.text
    planned.post(f"/api/sessions/{s['id']}/every-week", json={})
    assert session_of(planned, "Legs", 1)["minutes"] == s["minutes"] - 5


def test_split_again_the_session_is_the_plans(planned):
    s = session_of(planned, "Legs")
    put(planned, s, joined)
    back = put(planned, s, lambda items: items)
    assert marks(back["exercises"]) == [None, None] and "everyWeek" not in back


def test_an_app_that_does_not_know_them_leaves_them(planned):
    s = session_of(planned, "Legs")
    put(planned, s, joined)
    old = put(planned, s, lambda items: [{k: v for k, v in x.items() if k != "superset"} for x in items])
    assert marks(old["exercises"]) == [1, 1]
    alone = put(planned, s, lambda items: [{k: v for k, v in x.items() if k != "superset"} for x in items][:1])
    assert marks(alone["exercises"]) == [None]


def test_a_swap_for_every_week_stays_in_the_superset(planned):
    s = session_of(planned, "Legs")
    put(planned, s, joined)
    planned.post(f"/api/sessions/{s['id']}/every-week", json={})
    planned.post(f"/api/sessions/{s['id']}/swap", json={"exercise": "barbell-squat", "name": "Leg Press"})
    assert planned.post(f"/api/sessions/{s['id']}/every-week", json={"exercise": "barbell-squat"}).status_code == 200
    assert marks(session_of(planned, "Legs", 1)["exercises"]) == [1, 1]


def test_written_in_the_editor(planned):
    def save(mark):
        p = planned.get("/api/program/draft").json()["program"]
        rows = lambda w: [{k: x[k] for k in ("id", "sets", "reps", "seconds")} | {"superset": mark} for x in w["exercises"]]  # noqa: E731
        body = {"name": p["name"], "weeks": p["weeks"], "goals": p["goals"], "workouts": [
            {k: w[k] for k in ("day", "kind", "title", "minutes", "sport", "steps")} | {"exercises": rows(w)} for w in p["workouts"]]}
        r = planned.put("/api/program", json=body)
        assert r.status_code == 200, r.text

    save(1)
    assert marks(session_of(planned, "Legs", 1)["exercises"]) == [1, 1]
    save(None)
    assert marks(session_of(planned, "Legs", 1)["exercises"]) == [None, None]


# ---- the sample plans ----------------------------------------------------------------------------------------
def test_short_and_hard_is_made_of_supersets(fresh, monday, monkeypatch):
    at(monkeypatch, monday)
    shown = fresh.get("/api/sample-plans/short-and-hard").json()["variants"][0]["stages"][0]["days"][0]["items"]
    assert marks(shown) == [1, 1, 2, 2, None]
    r = fresh.post("/api/sample-plans/short-and-hard/start", json={"variant": "", "days": [1, 4], "weeks": 6, "sport": "", "keep": False})
    assert r.status_code in (200, 201), r.text
    first = [x for d in fresh.get("/api/program").json()["program"]["days"] for w in d["workouts"] for x in w["exercises"]][:5]
    assert marks(first) == [1, 1, 2, 2, None] and "Take turns" not in str(first)


# ---- on the phone (frontend/js/utils/supersets.js and shorten.js) ----------------------------------------------
JS = Path(__file__).resolve().parents[2] / "frontend" / "js" / "utils"
on_the_phone = pytest.mark.skipif(not shutil.which("node"), reason="needs node")


def js(script):
    code = f"""
    import * as s from {json.dumps((JS / 'supersets.js').as_uri())};
    import {{ shortenExercises }} from {json.dumps((JS / 'shorten.js').as_uri())};
    const x = (id, sets = 3, superset = null) => ({{ id, sets, reps: 10, superset }});
    const say = (list) => list.map((e) => `${{e.id}}${{e.sets}}${{e.superset ? `:${{e.superset}}` : ''}}`).join(' ');
    console.log(JSON.stringify((() => {{ {script} }})()));
    """
    return json.loads(subprocess.run(["node", "--input-type=module", "-e", code], capture_output=True, text=True, check=True).stdout)


@on_the_phone
def test_join_and_split():
    assert js("""const list = [x('a', 4), x('b'), x('c', 2), x('d')];
        const two = s.join(list, 'a', list[2]); const three = s.join(two, 'c', x('new', 1));
        return [say(two), say(three), say(s.split(three, 'c')), say(s.setRounds(two, 'c', 5)), say(s.tidy(two.slice(1)))];""") == [
        "a4:1 c4:1 b3 d3", "a4:1 c4:1 new4:1 b3 d3", "a4 c4 new4 b3 d3", "a5:1 c5:1 b3 d3", "c4 b3 d3"]


@on_the_phone
def test_undo_brings_the_superset_back():
    assert js("""const before = [x('a', 3, 1), x('b', 3, 1), x('c')]; const without = s.tidy(before.filter((e) => e.id !== 'b'));
        return [say(without), say(s.marksAs([without[0], before[1], without[1]], before))];""") == ["a3 c3", "a3:1 b3:1 c3"]


@on_the_phone
def test_round_by_round_and_the_minutes_saved():
    assert js("""const two = [x('a', 2, 1), x('b', 3, 1)]; const single = [x('a'), x('b')];
        return [s.inOrder(two, (id) => two.find((e) => e.id === id).sets).map((t) => t.id + t.set).join(' '),
          s.minutesSaved(single, s.join(single, 'a', single[1])), s.minutesSaved(s.join(single, 'a', single[1]), single)];""") == [
        "a0 b0 a1 b1 b2", 5, -5]


@on_the_phone
def test_exercises_that_disturb_each_other():
    assert js("""const press = { primary: ['chest'], secondary: ['triceps'] }; const row = { primary: ['back'], secondary: ['biceps'] };
        return [s.disturbs(press, row), s.disturbs(press, { primary: ['triceps'] }), s.disturbs({ primary: ['triceps'] }, press)];""") == [False, True, True]


@on_the_phone
def test_less_time_takes_whole_rounds():
    sets = js("""const list = [x('a', 4), x('b', 4, 1), x('c', 4, 1), x('d', 4)];
        return [45, 30, 20].map((goal) => shortenExercises(list, 60, goal).parts.map((p) => p.sets ?? p));""")
    for left in sets:
        assert left[1] == left[2] or 0 in left[1:3], sets
    assert sum(sets[0]) > sum(sets[1]) > sum(sets[2])

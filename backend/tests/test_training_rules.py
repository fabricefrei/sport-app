"""The plan follows sound training: few short hard sessions, long sessions easy, balanced legs, and session
lengths the coach picks itself unless the user set a limit (fake provider, no network)."""
import datetime as dt

import pytest

from app.ai.planner import load_prompt
from app.services import planning
from tests.ai.conftest import call
from tests.test_planning import ex, fresh, good, gym, monday, run, sessions, setup, use, week  # noqa: F401

DAYS = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")


def free_days(c, days=("Mon", "Tue", "Thu", "Fri", "Sat")):
    """Training days without a time limit: the coach decides how long."""
    assert c.put("/api/profile", json={"statement": "Health first, my VO2max is lacking. Keep my strength."}).status_code == 200
    r = c.put("/api/profile/availability", json={"days": [{"day": d, "on": d in days, "minutes": 0} for d in DAYS]})
    assert r.status_code == 200, r.text


def ride(minutes, zone=2, title="Long Z2 ride", work=None):
    """A ride: `work` minutes in `zone` (all of it when None) between a 10 min warm-up and cool-down."""
    work = minutes - 20 if work is None else work
    steps = [{"kind": "warmup", "zone": 1, "minutes": 10}, {"kind": "work", "zone": zone, "minutes": work}]
    if minutes - 20 - work > 0:
        steps.append({"kind": "recover", "zone": 1, "minutes": minutes - 20 - work})
    steps.append({"kind": "cooldown", "zone": 1, "minutes": 10})
    return {"kind": "endurance", "sport": "ride", "title": title, "minutes": minutes, "summary": "Builds the base.",
            "steps": steps}


def legs(quads=3, hams=3):
    out = [ex("barbell-squat", quads, 6)]
    if hams:
        out.append(ex("romanian-dead-lift", hams, 8))
    return gym("Legs and core", out + [ex("plank", hold=40)])


def feedback(fresh, use, plan):
    """Send `plan`, then a good one; return what the app told the coach about the first."""
    fake = use([[call("propose_week_plan", plan)], [call("propose_week_plan", good(plan_monday(plan)), "c2")], "Done."])
    fresh.post("/api/plan/generate", json={})
    result = fake.calls[1]["messages"][-1].tool_results[0]
    return result.content if result.is_error else ""


def plan_monday(plan):
    return dt.date.fromisoformat(plan["week_start"])


# ---- what the user complained about: a 1 h 45 "VO2max" ride, two VO2max sessions, few hamstrings -------
@pytest.mark.parametrize("bad,words", [
    # the Saturday of the reported week: 1 h 45 called VO2max intervals
    (lambda m: week(m, tue=[run()], sat=[ride(105, 5, "Bike VO2max intervals", work=24)]), "lasts at most 75 min"),
    (lambda m: week(m, sat=[ride(70, 5, "Bike VO2max intervals", work=40)]), "VO2max work adds up to about 12-30 min"),
    (lambda m: week(m, sat=[ride(105, 2, "Bike VO2max intervals")]), "the title promises hard work"),
    (lambda m: week(m, mon=[run()], tue=[run()]), "back to back"),
    (lambda m: week(m, mon=[run()], thu=[run()], sat=[run()]), "At most 2 sessions a week"),
    (lambda m: week(m, mon=[gym(exercises=[ex("barbell-squat", 4, 6), ex("leg-press", 4)])], thu=[legs(3, 1)]),
     "11 quad sets but only 1 hamstring sets"),
    (lambda m: week(m, sat=[ride(250)]), "at most 240"),
])
def test_unsound_plans_go_back_to_the_coach(fresh, use, monday, bad, words):
    free_days(fresh)
    said = feedback(fresh, use, bad(monday))
    assert words in said
    assert fresh.get("/api/plan/job").json()["status"] == "done" and len(sessions(fresh)) == 5


def test_a_sound_week_passes_and_long_days_are_free_without_a_limit(fresh, use, monday):
    free_days(fresh)
    plan = week(monday, mon=[legs()], tue=[run()], thu=[gym("Upper body + neck", [ex("pull-ups"), ex("bench-press")])],
                fri=[ride(50)], sat=[ride(150)])
    fake = use([[call("propose_week_plan", plan)], "Done."])
    fresh.post("/api/plan/generate", json={})
    assert fresh.get("/api/plan/job").json()["status"] == "done", fake.calls[-1]["messages"][-1]
    assert [s["minutes"] for s in sessions(fresh)][-1] == 150
    request = fake.calls[0]["messages"][-1].text
    assert "max_minutes" not in request  # no limit set: the coach picks the length


def test_a_hard_own_activity_counts_as_a_hard_day(fresh, use, monday):
    free_days(fresh)
    r = fresh.post("/api/profile/own-activities", json={"title": "Football", "repeat": "weekly", "day": "Wed",
                                                         "minutes": 90, "intensity": "hard", "loads": ["Legs"]})
    assert r.status_code in (200, 201), r.text
    said = feedback(fresh, use, week(monday, thu=[run()]))
    assert "back to back" in said and "Football (own activity)" in said


def test_a_limit_the_user_sets_still_holds(fresh, use, monday):
    free_days(fresh)
    fresh.put("/api/profile/availability", json={"days": [{"day": "Sat", "on": True, "minutes": 90}]})
    days = {d["day"]: d for d in fresh.get("/api/profile/availability").json()["days"]}
    assert days["Sat"]["minutes"] == 90 and days["Mon"]["minutes"] == 0 and days["Mon"]["on"]
    fake = use([[call("propose_week_plan", week(monday, sat=[ride(150)]))], [call("propose_week_plan", good(monday), "c2")], "Done."])
    fresh.post("/api/plan/generate", json={})
    assert '"max_minutes": 90' in fake.calls[0]["messages"][-1].text
    assert "only 90 min are available" in fake.calls[1]["messages"][-1].tool_results[0].content
    # switching a day on without a time leaves it free; 0 removes a limit
    fresh.put("/api/profile/availability", json={"days": [{"day": "Wed", "on": True}, {"day": "Sat", "on": True, "minutes": 0}]})
    days = {d["day"]: d for d in fresh.get("/api/profile/availability").json()["days"]}
    assert days["Wed"]["minutes"] == 0 and days["Sat"]["minutes"] == 0


# ---- the muscle targets in Progress ---------------------------------------------------------------
def test_a_leg_focus_covers_quads_hamstrings_and_glutes():
    targets = {t["label"]: t for t in planning.muscle_targets(["Quads", "Core"])}
    assert targets["Hamstrings"].get("focus") and targets["Glutes"].get("focus")
    assert (targets["Hamstrings"]["min"], targets["Hamstrings"]["max"]) == (targets["Quads"]["min"], targets["Quads"]["max"])
    assert not targets["Chest"].get("focus")


def test_saved_targets_without_hamstrings_are_shown_balanced(fresh, use, monday):
    setup(fresh)
    plan = good(monday) | {"focus_groups": ["Core", "Neck", "Quads", "Glutes", "Upper back"]}
    use([[call("propose_week_plan", plan)], "Done."])
    fresh.post("/api/plan/generate", json={})
    muscles = {m["label"]: m for m in fresh.get("/api/progress/goals").json()["muscles"]}
    assert muscles["Hamstrings"]["focus"] is True


# ---- the prompts carry the rules -------------------------------------------------------------------
def test_the_prompts_teach_sound_training():
    week_prompt = load_prompt("plan_week")
    for words in ("80 %", "12-30 min of zone 5 work", "45-75 min", "never a target", "half as many hamstring sets"):
        assert words in week_prompt
    for name in ("coach_chat", "mcp"):
        assert "hamstring" in load_prompt(name) and "45-75 min" in load_prompt(name)

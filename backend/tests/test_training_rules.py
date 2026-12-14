"""Sound training is the coach's default knowledge (ai/prompts/guidelines.txt), not a rule the app enforces: only
safety (library, equipment, the user's days and limits, weight jumps) and the user's own wishes are checked.
Session lengths are the coach's choice unless the user set a limit (fake provider, no network)."""
import datetime as dt

import pytest

from app.ai.planner import load_prompt
from app.services import planning
from tests.ai.conftest import call
from tests.test_planning import ex, fresh, good, gym, monday, prog, run, sessions, setup, use, week  # noqa: F401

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
    fake = use([[call("propose_program", prog(plan))], [call("propose_program", prog(good(plan_monday(plan))), "c2")], "Done."])
    fresh.post("/api/plan/generate", json={})
    if len(fake.calls) < 2:
        return ""
    result = fake.calls[1]["messages"][-1].tool_results[0]
    return result.content if result.is_error else ""


def plan_monday(plan):
    return dt.date.fromisoformat(plan["week_start"])


# ---- training science is guidance for the coach, not a check ------------------------------------------
@pytest.mark.parametrize("plan", [
    lambda m: week(m, tue=[run()], sat=[ride(105, 5, "Bike VO2max intervals", work=24)]),  # a long interval session
    lambda m: week(m, mon=[run()], tue=[run()]),  # hard days back to back
    lambda m: week(m, mon=[run()], thu=[run()], sat=[run()]),  # three hard sessions
    lambda m: week(m, mon=[gym(exercises=[ex("barbell-squat", 4, 6), ex("leg-press", 4)])], thu=[legs(3, 1)]),  # few hamstrings
])
def test_the_coach_decides_training_details_the_app_does_not_refuse_them(fresh, use, monday, plan):
    free_days(fresh)
    assert feedback(fresh, use, plan(monday)) == ""
    assert fresh.get("/api/plan/job").json()["status"] == "done"


def test_a_day_over_four_hours_goes_back_to_the_coach(fresh, use, monday):
    free_days(fresh)
    assert "at most 240" in feedback(fresh, use, week(monday, sat=[ride(250)]))
    assert fresh.get("/api/plan/job").json()["status"] == "done" and len(sessions(fresh)) == 5


def test_a_sound_week_passes_and_long_days_are_free_without_a_limit(fresh, use, monday):
    free_days(fresh)
    plan = week(monday, mon=[legs()], tue=[run()], thu=[gym("Upper body + neck", [ex("pull-ups"), ex("bench-press")])],
                fri=[ride(50)], sat=[ride(150)])
    fake = use([[call("propose_program", prog(plan))], "Done."])
    fresh.post("/api/plan/generate", json={})
    assert fresh.get("/api/plan/job").json()["status"] == "done", fake.calls[-1]["messages"][-1]
    assert [s["minutes"] for s in sessions(fresh)][-1] == 150
    request = fake.calls[0]["messages"][-1].text
    assert "max_minutes" not in request  # no limit set: the coach picks the length


def test_a_limit_the_user_sets_still_holds(fresh, use, monday):
    free_days(fresh)
    fresh.put("/api/profile/availability", json={"days": [{"day": "Sat", "on": True, "minutes": 90}]})
    days = {d["day"]: d for d in fresh.get("/api/profile/availability").json()["days"]}
    assert days["Sat"]["minutes"] == 90 and days["Mon"]["minutes"] == 0 and days["Mon"]["on"]
    fake = use([[call("propose_program", prog(week(monday, sat=[ride(150)])))], [call("propose_program", prog(good(monday)), "c2")], "Done."])
    fresh.post("/api/plan/generate", json={})
    assert '"max_minutes": 90' in fake.calls[0]["messages"][-1].text
    assert "sat: 150 min planned but only 90 min are available" in fake.calls[1]["messages"][-1].tool_results[0].content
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
    use([[call("propose_program", prog(plan))], "Done."])
    fresh.post("/api/plan/generate", json={})
    muscles = {m["label"]: m for m in fresh.get("/api/progress/goals").json()["muscles"]}
    assert muscles["Hamstrings"]["focus"] is True


# ---- the prompts carry the knowledge -----------------------------------------------------------------
def test_the_guidelines_teach_sound_training_and_every_coach_reads_them():
    guide = load_prompt("guidelines")
    for words in ("polarised and pyramidal", "Milanović 2015", "A preference the user states", "only when the user's profile matches"):
        assert words in guide
    # principles, not prescriptions: no fixed session lengths, nothing sport-specific outside its section
    general = guide.split("Specific situations")[0]
    assert "45-70" not in guide and "45-75" not in guide and "cycl" not in general.lower()
    assert "never a target" in load_prompt("program")
    for name in ("program", "coach_chat", "mcp"):
        assert "guidelines below" in load_prompt(name)
    mcp = load_prompt("mcp")
    assert "adjustments, not planning from scratch" in mcp and "propose_program" in mcp and "get_program" in mcp

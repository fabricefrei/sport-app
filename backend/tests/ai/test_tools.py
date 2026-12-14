import json

import pytest

from app.ai.tools import TOOLS, ToolArgumentError, tool_defs, validate_args

EXPECTED = {"get_profile", "get_intake", "update_profile", "get_week_plan", "propose_week_plan", "set_next_weights",
            "adjust_today", "get_recent_training", "add_own_activity", "explain_exercise", "write_exercise_pose",
            "search_exercises", "propose_approach", "get_program", "propose_program", "check_exercise_muscles"}


def test_all_tools_defined_with_plain_json_schema():
    assert set(TOOLS) == EXPECTED
    for d in tool_defs():
        s = json.loads(json.dumps(d.input_schema))  # plain, serialisable
        assert s["type"] == "object" and "$defs" not in s and "$ref" not in json.dumps(s)
        assert d.description


def test_week_plan_validation():
    ok = {"week_start": "2026-12-14", "split": "Upper/Lower", "split_reason": "4 days",
          "days": [{"date": "2026-12-14", "sessions": [{"kind": "strength", "title": "Upper", "minutes": 50,
                    "exercises": [{"exercise": "bench-press", "sets": 3, "reps": 8, "weight_kg": 60, "why": "up"}]}]}]}
    assert validate_args("propose_week_plan", ok).split == "Upper/Lower"
    rest_and_run = {**ok, "days": [{"date": "2026-12-15", "sessions": []}, {"date": "2026-12-16", "sessions": [
        {"kind": "endurance", "sport": "run", "title": "Easy run", "minutes": 40, "summary": "Aerobic base.",
         "steps": [{"kind": "warmup", "zone": 1, "minutes": 10}, {"zone": 2, "minutes": 30, "target": "easy"}]},
        {"kind": "mobility", "title": "Stretch", "minutes": 10,
         "exercises": [{"exercise": "kneeling-hip-flexor", "sets": 2, "hold_seconds": 45, "why": "hips"}]}]}]}
    assert len(validate_args("propose_week_plan", rest_and_run).days) == 2
    for mutate in (
        lambda d: d["days"][0]["sessions"][0].pop("exercises"),
        lambda d: d["days"][0].update(date="2026-12-30"),
        lambda d: d["days"][0]["sessions"][0].update(bogus=1),
        lambda d: d.update(week_start="2026-12-15"),  # not a Monday
        lambda d: d["days"][0]["sessions"][0]["exercises"][0].pop("reps"),  # neither reps nor hold
        lambda d: d["days"][0]["sessions"].append({"kind": "endurance", "title": "Run", "minutes": 30,
                                                   "steps": [{"zone": 2, "minutes": 30}]}),  # no sport
    ):
        import copy
        bad = copy.deepcopy(ok)
        mutate(bad)
        with pytest.raises(ToolArgumentError):
            validate_args("propose_week_plan", bad)


def test_confirm_first_and_activity_rules():
    assert validate_args("update_profile", {"goal": "x"}).confirm is False
    with pytest.raises(ToolArgumentError):
        validate_args("add_own_activity", {"title": "Football", "schedule": "weekly", "minutes": 60, "intensity": "hard"})
    a = validate_args("add_own_activity", {"title": "Football", "schedule": "weekly", "weekday": "tue",
                                           "minutes": 60, "intensity": "hard", "loads": ["legs"]})
    assert a.confirm is False


def test_checkin_option_and_pose():
    with pytest.raises(ToolArgumentError):
        validate_args("adjust_today", {"option": "tired"})
    pose = {"stance": "stand", "joints": {"l_knee": 170}}
    assert validate_args("write_exercise_pose", {"exercise": "squat", "start": pose, "end": pose})
    with pytest.raises(ToolArgumentError):
        validate_args("write_exercise_pose", {"exercise": "squat", "start": {"stance": "fly", "joints": {}}, "end": pose})


def test_unknown_tool():
    with pytest.raises(ToolArgumentError):
        validate_args("nope", {})

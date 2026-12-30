"""Builds the minimised context sent to the AI. Allow-list only: anything not listed here
(name, birthday, location, GPS, raw heart-rate or power streams, ...) is dropped, at any depth."""

from __future__ import annotations

from typing import Any

MAX_TEXT = 500
MAX_GOAL = 2000  # the goal text is the user's whole brief (setup allows 2000 characters): never cut it
MAX_ITEMS = 50

# spec: "str" | "text" (long str, up to MAX_GOAL) | "int" | "num" | "bool" | "strs" (list of str) | "nums" (map str -> number)
#       | {"list": {field: spec}} | {"obj": {field: spec}}
ALLOWED: dict[str, Any] = {
    "today": "str",
    "goal": "text",
    "goal_written": "str",  # the day the goal text was written: "today" or "this week" in it mean that day
    "priorities": "strs",
    # what the coach learned when getting started (ai/intake.py), one short note per topic
    "about": {"obj": {"experience": "str", "sports": "str", "place": "str", "preferences": "str", "health": "str",
                      "upcoming": "str", "data": "str", "start": "str"}},
    "constraints": "strs",
    "equipment_missing": "strs",
    "availability": {"list": {"day": "str", "on": "bool", "max_minutes": "int"}},  # no max_minutes: the coach decides
    "training_days": "str",  # "any": the week is a list done in any order, a date only says the order; else left out
    # holiday, trip, ill: marked in the app, both days included; "nothing" or only a "stretch" there
    "days_off": {"list": {"from": "str", "to": "str", "allow": "str"}},
    "focus_notes": {"list": {"kind": "str", "text": "str", "since": "str"}},
    "own_activities": {"list": {"title": "str", "schedule": "str", "weekday": "str", "date": "str",
                                "not_on": "strs",  # dates from this week on that the user took out
                                "minutes": "int", "intensity": "str", "loads": "strs"}},
    "weekly_sets": "nums",  # muscle -> sets this week
    # what Progress › Sets this week shows: done, planned and the box (in range from min to max)
    "weekly_set_targets": {"list": {"group": "str", "done": "int", "planned": "int", "min": "int", "max": "int",
                                    "focus": "bool"}},
    "recent_sessions": {"list": {"date": "str", "kind": "str", "title": "str", "minutes": "int",
                                 "sport": "str", "intensity": "str",  # of one logged by hand on top of the plan
                                 "feel": "str", "volume_kg": "num"}},
    "recent_activities": {"list": {"date": "str", "kind": "str", "sport": "str", "minutes": "int", "intensity": "str",
                                   "distance_km": "num", "avg_hr": "num", "max_hr": "num", "avg_power_w": "num",
                                   "normalized_power_w": "num", "tss": "num", "hr_load": "num",
                                   "hr_drift_pct": "num", "efficiency_factor": "num", "elevation_gain_m": "num",
                                   "hr_zone_minutes": "nums", "power_zone_minutes": "nums",
                                   # the planned session it counted for, and its hard parts planned against done
                                   "planned": {"obj": {"title": "str", "sport": "str", "minutes": "int"}},
                                   "intervals_from": "str",
                                   "intervals": {"list": {"n": "int", "planned_min": "num", "zone_planned": "int",
                                                          "duration_s": "int", "avg_hr": "num", "max_hr": "num",
                                                          "avg_power": "num", "pace_s_km": "int",
                                                          "avg_speed_kmh": "num", "zone_reached": "int",
                                                          "result": "str", "hr_drop_60s": "num"}}}},
    # services/endurance_progress.py: per sport and kind of workout, the last points of one measure (12 weeks)
    "endurance_trends": {"obj": {
        "trends": {"list": {"sport": "str", "kind": "str", "change_pct": "num", "better": "bool",
                            "points": {"list": {"date": "str", "value": "num", "hr": "num", "drift_pct": "num"}}}},
        "weeks": {"list": {"week": "str", "easy": "int", "moderate": "int", "hard": "int"}}}},
    "power_summary": {"obj": {"ftp_w": "num", "avg_power_w": "num", "normalized_power_w": "num",
                              "max_power_w": "num", "trend": "str"}},
    "hr_summary": {"obj": {"resting_hr": "num", "avg_hr": "num", "max_hr": "num", "trend": "str"}},
    "fitness": {"obj": {"vo2max": "num", "vo2max_4_weeks_ago": "num", "vo2max_cycling": "num",
                        "strength_score": "num"}},
    "body_weight": {"obj": {"kg": "num", "date": "str"}},  # the latest entry only, never the history
    # services/progress.summary: the program's goals against their numbers, each lift's trend, planned vs done
    "progress": {"obj": {
        "goals": {"list": {"goal": "str", "track": "str", "unit": "str", "value": "num", "start": "num",
                           "target": "num", "pct": "int", "expected": "int", "status": "str"}},
        "lifts": {"list": {"exercise": "str", "in_program": "bool", "sessions": "int", "last_kg": "num",
                           "best_kg": "num", "best_date": "str", "kg_per_week": "num", "status": "str",
                           "sessions_since_best": "int", "change_pct": "num", "since": "str"}},
        "strength_index": {"obj": {"value": "num", "before": "num", "lifts": "int", "since": "str", "of": "str"}},
        "consistency": {"obj": {"streak_weeks": "int",
                                "weeks": {"list": {"week": "str", "planned": "int", "done": "int"}}}}}},
    # services/training_base.py: the last 8 weeks in numbers, and the sample plan the app would suggest from them
    "training_base": {"obj": {"weeks": "int", "strength_days_a_week": "num", "muscle_groups_not_trained": "strs",
                              "endurance_minutes_a_week": "int", "hard_sessions_a_week": "num",
                              "sports": {"list": {"sport": "str", "times_a_week": "num", "minutes_each": "int",
                                                  "longest_in_30_days": "int"}},
                              "app_suggests": {"obj": {"plan": "str", "why": "str"}}}},
    # the weekly structure the user agreed with the coach (services/approach.py)
    "approach": {"obj": {"agreed": "str", "week": {"list": {"kind": "str", "per_week": "int", "minutes": "str",
                                                           "detail": "str"}},
                         "plans": "strs"}},
    # the program the user follows for several weeks (services/programs.py); details via get_program
    "program": {"obj": {"name": "str", "made_by": "str", "started": "str", "ends": "str", "week": "str", "split": "str",
                        "goals": "strs", "workouts": "strs", "changes_in_weeks": "str"}},
}

LABELS = {
    "today": "Today's date", "goal": "Your goal (your own words)",
    "goal_written": "The day you wrote your goal", "priorities": "Priorities",
    "about": "What you told the coach when getting started (experience, sports, place, preferences, health, plans, numbers)",
    "constraints": "Constraints you entered", "equipment_missing": "Equipment marked missing",
    "availability": "Training days (and a time limit where you set one)", "training_days": "That you train without fixed days",
    "days_off": "Days off you marked", "focus_notes": "Focus notes and complaints",
    "own_activities": "Your own activities", "weekly_sets": "Sets per muscle this week",
    "weekly_set_targets": "Sets per muscle this week against the target shown in Progress (the plan's sets)",
    "recent_sessions": "Recent session summaries",
    "recent_activities": "Recorded workouts (summary numbers: zones, power, heart rate, load, drift; the planned "
                         "session each counted for and its intervals planned against done)",
    "endurance_trends": "Endurance over 12 weeks per sport and kind: steady_power = normalized watts per heartbeat, "
                        "steady_speed = metres per heartbeat (higher is better), intervals_power = average watts and "
                        "intervals_pace = average s/km in the intervals (lower is better); minutes a week easy "
                        "(zones 1-2), moderate (3) and hard (4-5)",
    "power_summary": "Power summary (no second-by-second data)",
    "hr_summary": "Heart rate summary (no second-by-second data)", "fitness": "Fitness metrics (VO2max, strength score)",
    "body_weight": "Body weight (latest entry only, for pull-ups, dips and push-ups)",
    "training_base": "Your last 8 weeks in numbers (strength days, muscle groups left out, counted endurance minutes, "
                     "hard sessions, sports) and the sample plan that would complete them",
    "approach": "The weekly approach you agreed with the coach",
    "program": "Your program: name, who made it, period, week, split, goals and workouts",
    "progress": "Progress: the program's goals against their numbers (% of the way, on track or behind), each "
                "lift's estimated max with trend, best and stall, the strength index, sessions planned and done "
                "per week",
}


def _scalar(v: Any, kind: str) -> Any:
    if kind == "text":
        return v[:MAX_GOAL] if isinstance(v, str) else None
    ok = {"str": str, "bool": bool, "int": int, "num": (int, float)}[kind]
    if isinstance(v, bool) and kind in ("int", "num"):
        return None
    if not isinstance(v, ok):
        v = str(v) if kind == "str" and v is not None and isinstance(v, (int, float)) else v
        if not isinstance(v, ok):
            return None
    return v[:MAX_TEXT] if isinstance(v, str) else v


def _apply(value: Any, spec: Any) -> Any:
    if isinstance(spec, str):
        if spec == "strs":
            if not isinstance(value, (list, tuple)):
                return None
            return [s[:MAX_TEXT] for s in value[:MAX_ITEMS] if isinstance(s, str)]
        if spec == "nums":
            if not isinstance(value, dict):
                return None
            return {str(k): v for k, v in list(value.items())[:MAX_ITEMS]
                    if isinstance(v, (int, float)) and not isinstance(v, bool)}
        return _scalar(value, spec)
    if "list" in spec:
        if not isinstance(value, (list, tuple)):
            return None
        rows = (_apply(r, {"obj": spec["list"]}) for r in value[:MAX_ITEMS])
        return [r for r in rows if r]
    if not isinstance(value, dict):
        return None
    out = {k: _apply(value[k], s) for k, s in spec["obj"].items() if k in value}
    return {k: v for k, v in out.items() if v is not None}


def build_context(raw: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    """Return (context for the AI, human-readable list of what is sent)."""
    ctx: dict[str, Any] = {}
    sent: list[str] = []
    for key, spec in ALLOWED.items():
        if key not in raw:
            continue
        val = _apply(raw[key], spec)
        if val in (None, [], {}, ""):
            continue
        ctx[key] = val
        if isinstance(val, list):
            sent.append(f"{LABELS[key]}: {len(val)} item{'s' if len(val) != 1 else ''}")
        elif isinstance(val, dict):
            sent.append(f"{LABELS[key]}: {', '.join(val)}")
        else:
            sent.append(f"{LABELS[key]}: {val}")
    return ctx, sent

"""The Swiss physical activity recommendation (BASPO and BAG, 2023, hepa.admin.ch) as a compass: how far a week goes
toward it. Adults: 150 to 300 minutes of moderate endurance a week, or 75 to 150 hard ones (so a hard minute counts
twice), and strength on two or more days; from 65 also balance. Light activity does not count toward the minutes.
It never refuses a plan: every bit of movement counts.
"""
from __future__ import annotations

from typing import Any

TARGET = 150
STRENGTH_DAYS = 2
# How much one minute counts, by zone. A run-and-walk plan names its steps: jogging is hard, brisk walking moderate.
PER_ZONE = {1: 0, 2: 1, 3: 1, 4: 2, 5: 2}
PER_LABEL = {"Run": 2, "Walk": 1, "Walk briskly": 1}
PER_INTENSITY = {"easy": 0, "moderate": 1, "hard": 2}
# A gym session counts as a strength day only when it trains large muscles, not only neck and shoulders.
LARGE = {"quadriceps", "hamstrings", "glutes", "chest", "lats", "middle back"}


def minutes(workouts: list[dict[str, Any]]) -> int:
    """The counted endurance minutes of a week's workouts."""
    return sum(st["minutes"] * PER_LABEL.get(st.get("label") or "", PER_ZONE.get(st["zone"], 0))
               for w in workouts for st in w.get("steps") or [])


def view(counted: int, strength_days: int) -> dict[str, Any]:
    """The row on Your program: the short value and the sentences behind it."""
    pct = round(100 * counted / TARGET)
    lines = [f"Endurance: {counted} of {TARGET} minutes a week. Zone 2 and 3 count once, zone 4 and 5 twice, very easy "
             "minutes do not count.",
             f"Strength: {strength_days} of {STRENGTH_DAYS} days a week."]
    if counted < TARGET:
        lines.append(f"Still open: about {TARGET - counted} minutes, for example brisk walking or the way to work.")
    if strength_days < STRENGTH_DAYS:
        lines.append("Still open: strength for the whole body on a second day." if strength_days else
                     "Still open: strength for the whole body on two days.")
    done = counted >= TARGET and strength_days >= STRENGTH_DAYS
    return {"value": "Reached" if done else f"{min(pct, 100)} % · {strength_days} strength", "reached": done, "lines": lines}

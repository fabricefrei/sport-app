"""How endurance changes over weeks, from recorded workouts: one trend per sport and kind of workout.

- Steady workouts (no hard intervals found): distance or power per heartbeat (`ef` from workout_metrics:
  normalized power / heart rate on a ride with power, metres per minute / heart rate otherwise). Higher at the
  same effort means a better aerobic base; drift is shown beside it.
- Interval workouts: the average power (ride) or pace (run) of the intervals and their heart rate.
- Easy against hard minutes per week from the heart-rate zones (zones 1-2, 3, 4-5).

Summary numbers only: the coach gets the same rows (`endurance_trends` in ai/context.py), never a curve.
"""

from __future__ import annotations

import datetime as dt
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Activity, PlannedSession, User
from app.services import clock, endurance, fmt, garmin_sync

WEEKS = 12
MAX_POINTS = 10
SPORT_NAME = {"run": "runs", "ride": "rides", "swim": "swims", "row": "rows", "walk": "walks", "hike": "hikes",
              "ski": "ski sessions"}


def _workouts(db: Session, user: User, since: dt.date) -> list[tuple[Activity, PlannedSession | None]]:
    acts = list(db.scalars(select(Activity).where(
        Activity.user_id == user.id, Activity.kind == "endurance", Activity.source != "manual",
        Activity.start >= clock.at(since, 0)).order_by(Activity.start)))
    ids = {a.matched_session_id for a in acts if a.matched_session_id}
    plans = {s.id: s for s in db.scalars(select(PlannedSession).where(
        PlannedSession.user_id == user.id, PlannedSession.id.in_(ids)))} if ids else {}
    return [(a, plans.get(a.matched_session_id)) for a in acts]


def _pace(seconds: float) -> str:
    s = round(seconds)
    return f"{s // 60}:{s % 60:02d} /km"


def trends(db: Session, user: User) -> dict[str, Any]:
    """{"trends": [...], "weeks": [...]} for the last 12 weeks. A trend needs at least two workouts."""
    today = clock.today()
    since = today - dt.timedelta(weeks=WEEKS)
    ftp = garmin_sync._latest_metric(db, user, "ftp")
    series: dict[tuple[str, str], list[dict[str, Any]]] = {}
    monday = today - dt.timedelta(days=today.weekday())
    weeks = {monday - dt.timedelta(weeks=i): {"easy": 0.0, "moderate": 0.0, "hard": 0.0} for i in range(4)}

    for a, planned in _workouts(db, user, since):
        m = a.metrics or {}
        sport = garmin_sync.sport_for(m.get("sport", "")) or (planned.sport if planned else "") or "other"
        day = clock.local(a.start).date()
        zones = m.get("hr_zone_minutes") or {}
        week = weeks.get(day - dt.timedelta(days=day.weekday()))
        if week is not None and zones:
            week["easy"] += zones.get("below", 0) + zones.get("z1", 0) + zones.get("z2", 0)
            week["moderate"] += zones.get("z3", 0)
            week["hard"] += zones.get("z4", 0) + zones.get("z5", 0)

        steps = (planned.content or {}).get("steps", []) if planned else []
        found = [i for i in endurance.analyse(m, steps, sport=sport, ftp=ftp).get("intervals", [])
                 if i.get("start_min") is not None]
        point: dict[str, Any] = {"date": day.isoformat()}
        if found:
            hrs = [i["avg_hr"] for i in found if i.get("avg_hr")]
            if hrs:
                point["hr"] = round(sum(hrs) / len(hrs))
            watts = [i["avg_power"] for i in found if i.get("avg_power")]
            paces = [i["pace_s_km"] for i in found if i.get("pace_s_km")]
            if sport == "ride" and watts:
                point["value"] = round(sum(watts) / len(watts))
                series.setdefault((sport, "intervals_power"), []).append(point)
            elif paces:
                point["value"] = round(sum(paces) / len(paces))
                series.setdefault((sport, "intervals_pace"), []).append(point)
        elif m.get("ef") and (m.get("duration_s") or 0) >= 20 * 60:
            point["value"] = m["ef"]
            if m.get("hr_drift_pct") is not None:
                point["drift_pct"] = m["hr_drift_pct"]
            if m.get("avg_hr"):
                point["hr"] = m["avg_hr"]
            kind = "steady_power" if m.get("normalized_power") else "steady_speed"
            series.setdefault((sport, kind), []).append(point)

    out = []
    for (sport, kind), points in series.items():
        if len(points) < 2:
            continue
        points = points[-MAX_POINTS:]
        first, last = points[0]["value"], points[-1]["value"]
        lower_better = kind == "intervals_pace"
        change = round((last - first) / first * 100, 1) if first else 0.0
        out.append({"sport": sport, "kind": kind, "points": points, "change_pct": change,
                    "better": (change < 0) if lower_better else (change > 0)})
    out.sort(key=lambda t: t["points"][-1]["date"], reverse=True)
    return {"trends": out, "weeks": [{"week": d.isoformat(), **{k: round(v) for k, v in w.items()}}
                                     for d, w in sorted(weeks.items())]}


def _label(t: dict[str, Any]) -> tuple[str, str]:
    """Title and what the number means, for Progress."""
    name = SPORT_NAME.get(t["sport"], "workouts")
    return {
        "steady_power": (f"Easy {name}", "watts per heartbeat (normalized power / heart rate)"),
        "steady_speed": (f"Easy {name}", "metres per heartbeat (distance per minute / heart rate)"),
        "intervals_power": (f"Interval {name}", "average power in the intervals"),
        "intervals_pace": (f"Interval {name}", "average pace in the intervals"),
    }[t["kind"]]


def _show(t: dict[str, Any], value: float) -> str:
    if t["kind"] == "intervals_pace":
        return _pace(value)
    if t["kind"] == "intervals_power":
        return f"{round(value)} W"
    return fmt.number(round(value, 2))


def view(db: Session, user: User) -> dict[str, Any]:
    """Progress › Endurance: a line per trend (value now, change, the points) and easy / hard minutes a week."""
    data = trends(db, user)
    rows = []
    for t in data["trends"]:
        title, meaning = _label(t)
        last = t["points"][-1]
        since = dt.date.fromisoformat(t["points"][0]["date"])
        change = t["change_pct"]
        if t["kind"] == "intervals_pace" and change:  # a pace falls when it gets better: say it in words, not as a minus
            note = f"{fmt.number(abs(change))} % {'faster' if t['better'] else 'slower'} since {fmt.day_month(since)}"
        else:
            word = "better" if t["better"] else "the same" if change == 0 else "worse"
            note = f"{fmt.signed(change) if change else '±0'} % since {fmt.day_month(since)}, {word}"
        if t["kind"].startswith("intervals") and last.get("hr"):
            note += f" · last at {last['hr']} bpm"
        elif last.get("drift_pct") is not None:
            note += f" · drift last time {last['drift_pct']:+.1f} %"
        rows.append({"title": title, "meaning": meaning, "value": _show(t, last["value"]), "note": note,
                     "status": "good" if t["better"] else "same" if change == 0 else "under",
                     "points": [p["value"] for p in t["points"]],
                     "labels": [fmt.day_month(dt.date.fromisoformat(p["date"])) for p in t["points"]],
                     "texts": [_show(t, p["value"]) for p in t["points"]], "lowerBetter": t["kind"] == "intervals_pace",
                     "count": len(t["points"])})
    weeks = [{"label": fmt.day_month(dt.date.fromisoformat(w["week"])), "easy": w["easy"],
              "moderate": w["moderate"], "hard": w["hard"]} for w in data["weeks"]]
    return {"trends": rows, "weeks": weeks if any(w["easy"] or w["moderate"] or w["hard"] for w in weeks) else []}

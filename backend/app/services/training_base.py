"""What the user has trained in the last weeks, in a few numbers, and which sample plan would complete it. Plain
counting, no AI: the coach gets the summary with every call (`training_base` in ai/context.py) and weighs it, the
Sample plans screen shows the suggestion also without the coach.

Sources: recorded workouts (Garmin, FIT, Health Connect), workouts ticked off in the app, logged gym sets, the user's
fixed weekly activities, and the program there is (it counts as done from its first day).
"""
from __future__ import annotations

import datetime as dt
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Activity, PlannedSession, SetLog, User
from app.services import clock, fmt, garmin_sync, recommendation, sports
from app.services import profile as profile_svc

WEEKS = 8
LONGEST_DAYS = 30
HARD_MINUTES = 8  # that much in zone 4 and 5 makes a workout a hard one
ENDURANCE = ("run", "ride", "swim", "row", "walk", "hike", "ski")
# Sports that are no endurance workout of the plan, by words in a recording's sport or a title (English, German).
OTHER = {"team": ("football", "soccer", "fussball", "fußball", "handball", "basketball", "volleyball", "hockey", "tennis",
                  "badminton", "squash", "team"),
         "climbing": ("climb", "boulder", "kletter"), "yoga": ("yoga", "pilates"),
         "dance": ("ballet", "ballroom", "dance", "dancing", "tanzen", "tanzk", "tänz", "zumba", "aerobi")}


def sport_of(*texts: str) -> str:
    text = " ".join(texts).lower()
    group = next((sport for sport, words in OTHER.items() if any(w in text for w in words)), "")
    known = next((s for t in texts if (s := sports.get(t))), None)  # chosen from the list: a ski day is no cross-country skiing
    return group or (known["key"] if known else "") or next((s for t in texts if (s := garmin_sync.sport_for(t))), "") or "other"


def _counted(a: Activity, planned: PlannedSession | None) -> int:
    zones = (a.metrics or {}).get("hr_zone_minutes") or {}
    if zones:
        return round(sum(float(zones.get(f"z{z}", 0)) * weight for z, weight in recommendation.PER_ZONE.items()))
    steps = (planned.content or {}).get("steps") if planned is not None else None
    if steps:
        return min(recommendation.minutes([{"steps": steps}]), 2 * a.minutes)
    # logged without a watch: a day of skiing counts the time on the slope, not the lifts
    return round(a.minutes * sports.moving(a) * recommendation.PER_INTENSITY.get((a.metrics or {}).get("intensity"), 1))


def _hard(a: Activity, planned: PlannedSession | None) -> bool:
    zones = (a.metrics or {}).get("hr_zone_minutes") or {}
    if zones:
        return float(zones.get("z4", 0)) + float(zones.get("z5", 0)) >= HARD_MINUTES
    if felt := (a.metrics or {}).get("intensity"):
        return felt == "hard"
    return any((st.get("zone") or 0) >= 4 for st in ((planned.content or {}).get("steps") or [] if planned else []))


def summary(db: Session, user: User) -> dict[str, Any]:
    """The last eight weeks per week (fewer when the records are younger). {} when there is nothing at all."""
    from app.services.planning import GROUPS
    from app.services.progress import sets_per_group

    today = clock.today()
    since = today - dt.timedelta(weeks=WEEKS)
    acts = list(db.scalars(select(Activity).where(Activity.user_id == user.id, Activity.start >= clock.at(since, 0))
                           .order_by(Activity.start)))
    ids = {a.matched_session_id for a in acts if a.matched_session_id}
    plans = {s.id: s for s in db.scalars(select(PlannedSession).where(PlannedSession.id.in_(ids)))} if ids else {}
    logs = {clock.local(t).date() for t in db.scalars(select(SetLog.done_at).where(
        SetLog.user_id == user.id, SetLog.done_at >= clock.at(since, 0)))}
    gym_days = logs | {clock.local(a.start).date() for a in acts if a.kind == "strength"}
    sports: dict[str, dict[str, float]] = {}
    counted = hard = 0
    seen: dict[int, int] = {}  # weekday -> recordings the plan did not ask for
    for a in acts:
        if a.kind in ("strength", "mobility"):
            continue
        planned = plans.get(a.matched_session_id)
        day = clock.local(a.start).date()
        own = (a.metrics or {}).get("own_sport")
        name = own["name"].lower() if own else sport_of(
            str((a.metrics or {}).get("sport") or ""), planned.sport or "" if planned else "", a.title)
        s = sports.setdefault(name, {"times": 0, "minutes": 0, "longest": 0})
        s["times"] += 1
        s["minutes"] += a.minutes
        if day > today - dt.timedelta(days=LONGEST_DAYS):
            s["longest"] = max(s["longest"], a.minutes)
        counted += _counted(a, planned)
        hard += _hard(a, planned)
        if planned is None or (planned.content or {}).get("logged"):
            seen[day.weekday()] = seen.get(day.weekday(), 0) + 1
    first = min([*gym_days, *(clock.local(a.start).date() for a in acts)], default=None)
    weeks = max(1, min(WEEKS, -(-((today - first).days + 1) // 7))) if first else 1

    fixed = 0
    for o in profile_svc.own_activities(db, user):  # what the user does every week, unless the recordings show it
        if (o.schedule or {}).get("type") != "weekly":
            continue
        days = [d for d in o.schedule.get("days", []) if seen.get(fmt.WEEKDAYS.index(d), 0) < 2]
        if not days:
            continue
        s = sports.setdefault(sport_of(o.title), {"times": 0, "minutes": 0, "longest": 0})
        s["times"] += len(days) * weeks
        s["minutes"] += o.minutes * len(days) * weeks
        s["longest"] = max(s["longest"], o.minutes)
        fixed += len(days) * o.minutes * recommendation.PER_INTENSITY.get(o.intensity, 1)
        hard += len(days) * weeks * (o.intensity == "hard")
    if not gym_days and not sports:
        return {}
    trained = sets_per_group(db, user, since, days=7 * WEEKS + 1) if logs else {}
    return {"weeks": weeks, "strength_days_a_week": round(len(gym_days) / weeks, 1),
            "muscle_groups_not_trained": [g for g in GROUPS if not trained.get(g)] if trained else [],
            # as the Swiss recommendation counts: zone 2-3 once, zone 4-5 twice, very easy not at all
            "endurance_minutes_a_week": round(counted / weeks) + fixed, "hard_sessions_a_week": round(hard / weeks, 1),
            "sports": [{"sport": k, "times_a_week": round(v["times"] / weeks, 1), "minutes_each": round(v["minutes"] / v["times"]),
                        **({"longest_in_30_days": int(v["longest"])} if v["longest"] else {})}
                       for k, v in sorted(sports.items(), key=lambda kv: -kv[1]["times"])]}


def suggestion(db: Session, user: User, base: dict[str, Any] | None = None) -> dict[str, str] | None:
    """The sample plan that would complete what the user does: {"plan", "why"}, or None when nothing is missing.
    A hint in plain words; the coach may see it differently."""
    from app.services import programs

    base = summary(db, user) if base is None else base
    per = {s["sport"]: s["times_a_week"] for s in base.get("sports", [])}
    strength, counted = base.get("strength_days_a_week", 0), base.get("endurance_minutes_a_week", 0)
    program = programs.active(db, user)
    if program is not None:  # what the program plans counts too: suggest what neither has
        week = programs.week_workouts(program.data, programs.week_number(program, clock.today()))
        strength = max(strength, len({w["day"] for w in week if w["kind"] == "strength"}))
        counted = max(counted, recommendation.minutes(week))
        for w in week:
            if w["kind"] == "endurance":
                per[w["sport"]] = max(per.get(w["sport"], 0), sum(1 for x in week if x.get("sport") == w["sport"]))
    total = strength + sum(per.values())

    def hint(plan: str, why: str) -> dict[str, str]:
        return {"plan": plan, "why": why}

    if total < 0.5:
        return hint("first-steps", "There is no training in the app yet. New to the gym? Then start here.")
    if strength < 1.5:
        if per.get("run", 0) >= 1.5 and per["run"] >= per.get("ride", 0):
            return hint("strength-runners", "You run regularly. Strength for legs and trunk is what is missing.")
        if per.get("ride", 0) >= 1.5:
            return hint("strength-cyclists", "You ride regularly. Strength for legs, neck and trunk is what is missing.")
        if per.get("team", 0) >= 0.75:
            return hint("one-day-strength" if total >= 3 else "full-body-twice",
                        "Your team sport already brings hard endurance. Strength is what is missing.")
        if per.get("climbing", 0) >= 0.75:
            return hint("one-day-strength", "Climbing trains your back and arms. Legs, chest and shoulders are missing.")
        if per.get("yoga", 0) >= 0.75 and sum(per.values()) - per["yoga"] < 1:
            return hint("first-steps", "You are flexible and used to moving. Strength with real weights is what is missing.")
        if per.get("swim", 0) >= 0.75:
            return hint("full-body-twice", "Swimming trains mostly the upper body. Strong legs are what is missing.")
        return hint("full-body-twice", "You already do endurance. Strength for the whole body is what is missing.")
    if counted < recommendation.TARGET * 0.8:
        if per.get("team", 0) >= 0.75:
            return hint("health-base", "Strength and hard sport are there. Easy endurance is what is missing.")
        if strength >= 3.5:
            return hint("endurance-once", "You train strength on many days. One endurance workout completes it.")
        if sum(per.get(s, 0) for s in ENDURANCE) < 1.5:
            return hint("short-and-long", "Strength is there. Two endurance workouts a week complete it.")
        return hint("get-fitter", "Strength is there. A little more endurance completes the week.")
    if per.get("ride", 0) >= 1.5 and "Neck" in base.get("muscle_groups_not_trained", []):
        return hint("neck-back", "You ride a lot and train strength. Neck and upper back are what is missing.")
    return None

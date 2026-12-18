"""Progress tiles, goals, sets per muscle and the consistency calendar."""
import datetime as dt
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Exercise, Metric, PlannedSession, SetLog, User
from app.services import activities as act_svc
from app.services import clock, endurance_progress, fmt
from app.services.profile import get_profile

# Exercise muscle names (any case) -> the muscle group shown in Progress.
MUSCLE_GROUPS = {
    "quadriceps": "Quads", "quads": "Quads", "hamstrings": "Hamstrings", "glutes": "Glutes",
    "abdominals": "Core", "core": "Core", "obliques": "Core", "lower back": "Core", "neck": "Neck",
    "middle back": "Upper back", "upper back": "Upper back", "lats": "Upper back", "traps": "Upper back",
    "chest": "Chest", "shoulders": "Shoulders", "biceps": "Arms", "triceps": "Arms", "forearms": "Arms",
}
GOAL_SPECS = [  # metric, id, label, unit, suffix of the change
    ("ftp", "ftp", "FTP", "W", " W"),
    ("vo2max", "vo2", "VO2max", "ml/kg/min", ""),
    ("strength_score", "strength", "Strength", "/ 100", ""),
]


def series(db: Session, user: User, metric: str) -> list[Metric]:
    return list(db.scalars(select(Metric).where(Metric.user_id == user.id, Metric.metric == metric)
                           .order_by(Metric.measured_on, Metric.id)))


def sets_per_group(db: Session, user: User, start: dt.date, days: int = 7) -> dict[str, int]:
    lo, hi = clock.at(start, 0), clock.at(start + dt.timedelta(days=days), 0)
    logs = list(db.scalars(select(SetLog).where(SetLog.user_id == user.id, SetLog.done_at >= lo,
                                                SetLog.done_at < hi)))
    muscles = {e.slug: e.primary_muscles for e in db.scalars(select(Exercise).where(
        Exercise.slug.in_({log.exercise_slug or log.planned_exercise_slug for log in logs})))}
    counts: dict[str, int] = {}
    for log in logs:
        for group in {MUSCLE_GROUPS[m.lower()] for m in muscles.get(log.exercise_slug or log.planned_exercise_slug, []) if m.lower() in MUSCLE_GROUPS}:
            counts[group] = counts.get(group, 0) + 1
    return counts


def _rule_targets(db: Session, user: User) -> list[dict[str, Any]]:
    """The general ranges (keep / focus), used only for a week that has no plan."""
    from app.services.planning import GROUPS, muscle_targets  # late: planning imports this module

    p = get_profile(db, user)
    saved = [t for t in (p.muscle_targets if p else []) if isinstance(t, dict) and "label" in t]
    if saved and {t["label"] for t in saved} == set(GROUPS):  # ranges follow the current rules, not the saved numbers
        return muscle_targets([t["label"] for t in saved if t.get("focus")])
    return saved


def planned_sets_per_group(db: Session, user: User, monday: dt.date) -> dict[str, int] | None:
    """Strength sets per muscle group in that week's plan (done or still to come; moved and skipped sessions are no
    longer part of it), None when the week has no plan."""
    from app.services.planning import _sets_by_group  # late: planning imports this module

    rows = list(db.scalars(select(PlannedSession).where(
        PlannedSession.user_id == user.id, PlannedSession.date >= monday,
        PlannedSession.date < monday + dt.timedelta(days=7), PlannedSession.status.not_in(("moved", "skipped")))))
    if not rows:
        return None
    return _sets_by_group(db, [{"kind": s.kind, "content": s.content or {}} for s in rows])


def headroom(planned: int) -> int:
    """How far above the plan still counts as in range: a set or two more is fine, much more is "over"."""
    return max(2, -(-planned // 2))


def week_targets(db: Session, user: User, monday: dt.date | None = None) -> list[dict[str, Any]]:
    """Sets per muscle group this week against the target. With a plan for the week the target is that plan (the
    program the coach wrote for this user's goal): the box starts at the planned sets. Groups the plan leaves out
    have no box and are listed only once trained. Without a plan the general keep / focus ranges stand in."""
    from app.services.planning import GROUPS  # late: planning imports this module

    monday = monday or clock.monday(clock.today())
    done = sets_per_group(db, user, monday)
    p = get_profile(db, user)
    focus = {t["label"] for t in (p.muscle_targets if p else []) if isinstance(t, dict) and t.get("focus")}
    planned = planned_sets_per_group(db, user, monday)
    out: list[dict[str, Any]] = []
    if planned is None:
        for t in _rule_targets(db, user):
            out.append({"label": t["label"], "sets": done.get(t["label"], 0), "min": t.get("min", 0),
                        "max": t.get("max", 0), **({"focus": True} if t.get("focus") else {})})
        return out
    for g in GROUPS:
        n, did = planned.get(g, 0), done.get(g, 0)
        if not n and not did:
            continue
        out.append({"label": g, "sets": did, "planned": n, "min": n, "max": n + headroom(n) if n else 0,
                    **({"focus": True} if g in focus else {})})
    return out


def _adherence(db: Session, user: User) -> tuple[int, int]:
    today = clock.today()
    rows = db.scalars(select(PlannedSession).where(
        PlannedSession.user_id == user.id, PlannedSession.date > today - dt.timedelta(days=28),
        PlannedSession.date <= today, PlannedSession.status != "moved"))
    done = total = 0
    for s in rows:
        if s.status == "planned" and s.date == today:
            continue  # not decided yet
        total += 1
        done += s.status == "done"
    return done, total


def _weeks_between(a: dt.date, b: dt.date) -> int:
    return max(1, round((b - a).days / 7))


def progress_view(db: Session, user: User) -> dict[str, Any]:
    today = clock.today()
    done, total = _adherence(db, user)
    vo2, squat, pace = series(db, user, "vo2max"), series(db, user, "e1rm:squat"), series(db, user, "easy_pace")

    def tile(rows: list[Metric], label: str, value, note) -> dict[str, str]:
        return {"value": value(rows[-1]) if rows else "–", "label": label,
                "note": note(rows) if rows else "No data yet"}

    def change_note(unit: str, word: str = ""):
        def note(rows: list[Metric]) -> str:
            diff = round(rows[-1].value - rows[0].value, 1)
            return f"{fmt.signed(diff)}{unit} in {_weeks_between(rows[0].measured_on, today)} weeks{word}"
        return note

    def pace_note(rows: list[Metric]) -> str:
        diff = int(rows[0].value - rows[-1].value)
        month = fmt.MONTHS[rows[0].measured_on.month - 1]
        return f"{abs(diff)} s {'faster' if diff >= 0 else 'slower'} than in {month}"

    def mmss(m: Metric) -> str:
        return f"{int(m.value) // 60}:{int(m.value) % 60:02d} /km"

    review_msg, review = act_svc.latest_payload(db, user, "weekly_review")
    review_date = dt.date.fromisoformat(review["date"]) if review.get("date") else None
    return {
        "adherence": {"value": f"{round(100 * done / total)}%" if total else "–",
                      "label": "Sessions done, last 4 weeks", "note": f"{done} of {total}"},
        "weeklyHours": tile(vo2, "VO2max (Garmin estimate)", lambda m: fmt.number(m.value), change_note("")),
        "squat": tile(squat, "Squat, estimated max", lambda m: f"{fmt.number(m.value)} kg", change_note(" kg")),
        "aerobic": tile(pace, "Easy pace (Zone 2)", mmss, pace_note),
        "setsPerMuscle": [{"muscle": t["label"], "sets": t["sets"], "target": t["min"]} for t in week_targets(db, user)],
        "review": {"date": f"Weekly check, {fmt.day_month(review_date)}" if review_date else "",
                   "points": review.get("points", [])},
    }


def strength_index(db: Session, user: User) -> tuple[float, float, dt.date] | None:
    """(now, at the previous measurement, first day): the average estimated max of every lift logged in at least
    two sessions, relative to its first value (100 = where you started). None until there is something to compare."""
    by_lift: dict[str, list[Metric]] = {}
    for m in db.scalars(select(Metric).where(Metric.user_id == user.id, Metric.metric.like("e1rm:%"))
                        .order_by(Metric.measured_on, Metric.id)):
        by_lift.setdefault(m.metric, []).append(m)
    lifts = [rows for rows in by_lift.values() if len(rows) >= 2 and rows[0].value > 0]
    if not lifts:
        return None
    now = sum(rows[-1].value / rows[0].value for rows in lifts) / len(lifts) * 100
    before = sum(rows[-2].value / rows[0].value for rows in lifts) / len(lifts) * 100
    return round(now, 1), round(before, 1), min(rows[0].measured_on for rows in lifts)


def _goals(db: Session, user: User) -> list[dict[str, Any]]:
    out = []
    for metric, gid, label, unit, suffix in GOAL_SPECS:
        rows = series(db, user, metric)
        if not rows and metric == "strength_score" and (idx := strength_index(db, user)):
            now, before, since = idx
            out.append({"id": gid, "label": label, "value": fmt.number(round(now)), "unit": "start = 100",
                        "change": fmt.signed(round(now - before, 1)), "good": now >= before,
                        "note": f"Your lifts since {fmt.day_month(since)}"})
            continue
        if not rows:
            continue
        diff = round(rows[-1].value - rows[0].value, 1)
        out.append({"id": gid, "label": label, "value": fmt.number(rows[-1].value), "unit": unit,
                    "change": f"{fmt.signed(diff)}{suffix}", "good": diff >= 0,
                    "note": f"Since {fmt.MONTHS[rows[0].measured_on.month - 1]}"})
    return out


def _calendar(db: Session, user: User) -> list[list[Any]]:
    today = clock.today()
    start = clock.monday(today) - dt.timedelta(weeks=3)
    by_day: dict[dt.date, list[PlannedSession]] = {}
    for s in db.scalars(select(PlannedSession).where(PlannedSession.user_id == user.id, PlannedSession.date >= start,
                                                     PlannedSession.date < start + dt.timedelta(days=28))
                        .order_by(PlannedSession.id)):
        by_day.setdefault(s.date, []).append(s)

    def token(s: PlannedSession) -> str:
        if s.status == "done":
            return s.kind
        if s.status == "moved":
            return "moved"
        if s.status == "skipped" or s.date < today:
            return "missed"
        return "planned"

    rows = []
    for w in range(4):
        row: list[Any] = []
        for d in range(7):
            tokens = list(dict.fromkeys(token(s) for s in by_day.get(start + dt.timedelta(days=7 * w + d), [])))
            row.append(None if not tokens else tokens[0] if len(tokens) == 1 else tokens)
        rows.append(row)
    return rows


METRIC_GOALS = {  # track -> metric, unit
    "vo2max": ("vo2max", "ml/kg/min"), "ftp": ("ftp", "W"), "body_weight": ("body_weight", "kg"),
}


def _track_of(g: dict[str, Any], program_lifts: dict[str, str]) -> tuple[str, str]:
    """(track, exercise) of a program goal: what the coach set, else read from its words (programs written before
    goals carried a track): VO2max, FTP, body weight, or a lift of the program named in the goal."""
    if g.get("track"):
        return g["track"], g.get("exercise", "")
    text = f"{g.get('goal', '')} {g.get('measure', '')}".lower()
    if "vo2" in text:
        return "vo2max", ""
    if "ftp" in text:
        return "ftp", ""
    if "body weight" in text or "bodyweight" in text:
        return "body_weight", ""
    named = [slug for slug, name in program_lifts.items()
             if name.lower() in text or slug.replace("-", " ") in text]
    return ("exercise", max(named, key=len)) if named else ("", "")


def program_goals(db: Session, user: User) -> list[dict[str, Any]]:
    """The active program's goals with where the user stands now: the latest value of its number and the change
    since the program started (a lift: the sets of the last session it was logged in). A goal without a number
    keeps only its words."""
    from app.services import planning, programs

    p = programs.active(db, user)
    if p is None:
        return []
    slugs = {x["exercise"] for w in p.data.get("workouts", []) for x in w.get("exercises") or []}
    names = {e.slug: e.name for e in db.scalars(select(Exercise).where(Exercise.slug.in_(slugs)))} if slugs else {}
    lifts = None
    out = []
    for g in p.data.get("goals", []):
        track, slug = _track_of(g, names)
        row: dict[str, Any] = {"goal": g["goal"], "measure": g.get("measure", ""), "track": track, "now": "", "since": ""}
        if track in METRIC_GOALS:
            metric, unit = METRIC_GOALS[track]
            rows = series(db, user, metric)
            if rows:
                before = [m for m in rows if m.measured_on <= p.starts_on] or rows[:1]
                diff = round(rows[-1].value - before[-1].value, 1)
                row["now"] = f"{fmt.number(rows[-1].value)} {unit}"
                row["since"] = (f"{fmt.signed(diff)} since the program started" if rows[-1] is not before[-1]
                                else f"measured {fmt.day_month(rows[-1].measured_on)}")
        elif track == "exercise" and slug:
            lifts = planning.last_lifts(db, user, weeks=52) if lifts is None else lifts
            if (known := lifts.get(slug)):
                row["now"] = planning.last_text(known["sets"])
                row["since"] = f"{names.get(slug, slug)}, {fmt.day_month(known['date'])}"
        out.append(row)
    return out


def goals_view(db: Session, user: User) -> dict[str, Any]:
    done, total = _adherence(db, user)
    return {"programGoals": program_goals(db, user), "goals": _goals(db, user), "muscles": week_targets(db, user), "calendar": _calendar(db, user),
            "consistency": f"{done} of {total} in 4 weeks" if total else "No sessions yet",
            "endurance": endurance_progress.view(db, user)}

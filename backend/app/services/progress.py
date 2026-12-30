"""Progress tiles, goals, sets per muscle and the consistency calendar."""
import datetime as dt
import re
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Exercise, Metric, PlannedSession, SetLog, User
from app.services import activities as act_svc
from app.services import clock, endurance_progress, fmt, strength_progress
from app.services.profile import get_profile

# Exercise muscle names (any case) -> the muscle group shown in Progress.
MUSCLE_GROUPS = {
    "quadriceps": "Quads", "quads": "Quads", "hamstrings": "Hamstrings", "glutes": "Glutes",
    "abdominals": "Core", "core": "Core", "obliques": "Core", "lower back": "Core", "neck": "Neck",
    "middle back": "Upper back", "upper back": "Upper back", "lats": "Upper back", "traps": "Upper back",
    "chest": "Chest", "shoulders": "Shoulders", "serratus": "Shoulders",
    "rotator cuff": "Shoulders", "biceps": "Arms", "triceps": "Arms", "forearms": "Arms",
}
# Counted, and coloured on the map once trained, never with a target (the owner, 2026-12-30): planning, the short week and the training
# base know only the groups above, so a plan does not grow by these.
COUNTED_ONLY = {
    "calves": "Calves", "adductors": "Inner thighs", "abductors": "Outer hips", "hip flexors": "Hip flexors",
    "shins": "Shins",
}
SERIES_WEEKS = 26  # how far back the lines on Progress reach
GOAL_SPECS = [  # metric, id, label, unit, suffix of the change
    ("ftp", "ftp", "FTP", "W", " W"),
    ("vo2max", "vo2", "VO2max", "ml/kg/min", ""),
    ("strength_score", "strength", "Strength", "/ 100", ""),
]


def series(db: Session, user: User, metric: str) -> list[Metric]:
    return list(db.scalars(select(Metric).where(Metric.user_id == user.id, Metric.metric == metric)
                           .order_by(Metric.measured_on, Metric.id)))


def sets_per_group(db: Session, user: User, start: dt.date, days: int = 7) -> dict[str, int]:
    """Logged sets per muscle group (main muscles only), those without a target too."""
    group_of = MUSCLE_GROUPS | COUNTED_ONLY
    lo, hi = clock.at(start, 0), clock.at(start + dt.timedelta(days=days), 0)
    logs = list(db.scalars(select(SetLog).where(SetLog.user_id == user.id, SetLog.done_at >= lo,
                                                SetLog.done_at < hi)))
    muscles = {e.slug: e.primary_muscles for e in db.scalars(select(Exercise).where(
        Exercise.slug.in_({log.exercise_slug or log.planned_exercise_slug for log in logs})))}
    counts: dict[str, int] = {}
    for log in logs:
        for group in {group_of[m.lower()] for m in muscles.get(log.exercise_slug or log.planned_exercise_slug, []) if m.lower() in group_of}:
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
    have no box and are listed only once trained. Without a plan the general keep / focus ranges stand in. The muscles
    of COUNTED_ONLY follow at the end once trained, with neither a target nor `planned`."""
    from app.services.planning import GROUPS  # late: planning imports this module

    monday = monday or clock.monday(clock.today())
    done = sets_per_group(db, user, monday)
    p = get_profile(db, user)
    focus = {t["label"] for t in (p.muscle_targets if p else []) if isinstance(t, dict) and t.get("focus")}
    planned = planned_sets_per_group(db, user, monday)
    extra = [{"label": g, "sets": done[g], "min": 0, "max": 0} for g in COUNTED_ONLY.values() if done.get(g)]
    out: list[dict[str, Any]] = []
    if planned is None:
        for t in _rule_targets(db, user):
            out.append({"label": t["label"], "sets": done.get(t["label"], 0), "min": t.get("min", 0),
                        "max": t.get("max", 0), **({"focus": True} if t.get("focus") else {})})
        return out + extra
    for g in GROUPS:
        n, did = planned.get(g, 0), done.get(g, 0)
        if not n and not did:
            continue
        out.append({"label": g, "sets": did, "planned": n, "min": n, "max": n + headroom(n) if n else 0,
                    **({"focus": True} if g in focus else {})})
    return out + extra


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


def progress_view(db: Session, user: User) -> dict[str, Any]:
    done, total = _adherence(db, user)
    review_msg, review = act_svc.latest_payload(db, user, "weekly_review")
    review_date = dt.date.fromisoformat(review["date"]) if review.get("date") else None
    return {
        "adherence": {"value": f"{round(100 * done / total)}%" if total else "–",
                      "label": "Sessions done, last 4 weeks", "note": f"{done} of {total}"},
        "setsPerMuscle": [{"muscle": t["label"], "sets": t["sets"], "target": t["min"]} for t in week_targets(db, user)],
        "review": {"date": f"Weekly check, {fmt.day_month(review_date)}" if review_date else "",
                   "points": review.get("points", [])},
    }


def _points(rows: list[tuple[dt.date, float]]) -> list[dict[str, Any]]:
    """A line's points for the screen, oldest first, one per day (the day's last value)."""
    by_day = {day: round(value, 1) for day, value in rows}
    return [{"label": fmt.day_month(day), "value": value} for day, value in sorted(by_day.items())]


def lift_lines(db: Session, user: User) -> list[dict[str, Any]]:
    """Progress › Strength: every lift with two sessions or more as a line of its estimated max."""
    out = []
    for x in strength_progress.lifts(db, user, weeks=SERIES_WEEKS, recent=60):
        if len(x["points"]) < 2:
            continue
        change = x.get("change_kg")
        out.append({"id": x["exercise"], "name": x["name"], "family": x["family"], "status": x["status"],
                    "note": (f"{f'{fmt.signed(change)} kg' if change else 'The same'} since {fmt.day_month(x['since'])}"
                             if change is not None else ""),
                    "points": _points([(r["date"], r["value"]) for r in x["points"]])})
    return out


def week_bars(db: Session, user: User, weeks: int = 8) -> list[dict[str, Any]]:
    """Done of planned per week for Progress, oldest first; the running week counts all its sessions, also those
    still to come (`consistency` leaves them out: it judges, this shows)."""
    monday = clock.monday(clock.today())
    first = monday - dt.timedelta(weeks=weeks - 1)
    counts = {first + dt.timedelta(weeks=i): [0, 0] for i in range(weeks)}
    for s in db.scalars(select(PlannedSession).where(
            PlannedSession.user_id == user.id, PlannedSession.date >= first,
            PlannedSession.date < monday + dt.timedelta(days=7), PlannedSession.status != "moved")):
        n = counts[clock.monday(s.date)]
        n[0] += 1
        n[1] += s.status == "done"
    return [{"label": fmt.day_month(week), "planned": n[0], "done": n[1]} for week, n in counts.items()]


def _goals(db: Session, user: User) -> list[dict[str, Any]]:
    """The three tiles: FTP and VO2max from their measurements, strength from the strength index
    (strength_progress.index: the program's lifts since its start, 100 = where they started)."""
    out = []
    since = clock.today() - dt.timedelta(weeks=SERIES_WEEKS)
    for metric, gid, label, unit, suffix in GOAL_SPECS:
        if metric == "strength_score":
            if (idx := strength_progress.index(db, user)):
                out.append({"id": gid, "label": label, "value": fmt.number(round(idx["value"])), "unit": "start = 100",
                            "change": fmt.signed(round(idx["value"] - idx["before"], 1)), "good": idx["value"] >= idx["before"],
                            "note": (f"Program lifts since {fmt.day_month(idx['since'])}" if idx["program"]
                                     else f"Your lifts since {fmt.day_month(idx['since'])}"),
                            "points": _points(strength_progress.index_series(db, user))})
            continue
        rows = series(db, user, metric)
        if not rows:
            continue
        diff = round(rows[-1].value - rows[0].value, 1)
        out.append({"id": gid, "label": label, "value": fmt.number(rows[-1].value), "unit": unit,
                    "change": f"{fmt.signed(diff)}{suffix}", "good": diff >= 0,
                    "note": f"Since {fmt.MONTHS[rows[0].measured_on.month - 1]}",
                    "points": _points([(m.measured_on, m.value) for m in rows if m.measured_on >= since] or [(rows[-1].measured_on, rows[-1].value)])})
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


def _numbers_of(text: str) -> list[float]:
    return [float(n.replace(",", ".")) for n in re.findall(r"(?<![\w.,])\d+(?:[.,]\d+)?(?![\w])", text)]


def _metric_start(rows: list[Metric], starts_on: dt.date) -> float | None:
    """The last value measured before the program started, else the first one in it."""
    before = [m for m in rows if m.measured_on <= starts_on]
    return (before[-1] if before else rows[0]).value if rows else None


def _lift_start(rows: list[dict[str, Any]], starts_on: dt.date) -> float | None:
    """A lift's value when the program started: the last real session before it, else the first real one in it."""
    real = [r for r in rows if not r["finding"]]
    before = [r for r in real if r["date"] < starts_on]
    return (before[-1] if before else real[0])["value"] if real else None


def goal_status(value: float | None, start: float | None, target: float | None, elapsed: float) -> dict[str, Any]:
    """How far a goal is: `pct` of the way from start to target and `status` reached / on_track / behind, against
    `expected` (the share of the program that has passed). A keep goal (target = start) is reached while the value
    holds within 2 %. Without a value `no_data`, without a target `no_target`."""
    expected = round(100 * min(1.0, max(0.0, elapsed)))
    if value is None:
        return {"pct": None, "expected": expected, "status": "no_data"}
    if target is None or start is None:
        return {"pct": None, "expected": expected, "status": "no_target"}
    if abs(target - start) < 1e-9:
        held = value >= target * 0.98
        return {"pct": 100 if held else round(100 * value / target) if target else 0, "expected": expected,
                "status": "reached" if held else "behind"}
    pct = round(100 * (value - start) / (target - start))
    pct = max(-99, min(999, pct))
    status = "reached" if pct >= 100 else "on_track" if pct >= expected - 20 else "behind"
    return {"pct": pct, "expected": expected, "status": status}


def program_goals(db: Session, user: User) -> list[dict[str, Any]]:
    """The active program's goals with where the user stands: the latest value of its number, the value when the
    program started, the target and how far along it is (`goal_status`). A lift counts by its estimated max (the
    text `now` still shows the last sets). A goal without a number keeps only its words."""
    from app.services import planning, programs

    p = programs.active(db, user)
    if p is None:
        return []
    today = clock.today()
    elapsed = (today - p.starts_on).days / (7 * p.weeks) if p.weeks else 0.0
    slugs = {x["exercise"] for w in programs.all_workouts(p.data) for x in w.get("exercises") or []}
    names = {e.slug: e.name for e in db.scalars(select(Exercise).where(Exercise.slug.in_(slugs)))} if slugs else {}
    lifts = None
    out = []
    for g in p.data.get("goals", []):
        track, slug = _track_of(g, names)
        start, target = g.get("start"), g.get("target")
        if track in METRIC_GOALS and start is None and target is None:  # older programs: "VO2max from 44 to 46"
            nums = _numbers_of(g.get("measure", ""))
            start, target = (nums[0], nums[-1]) if len(nums) == 2 else (None, nums[0]) if len(nums) == 1 else (None, None)
        row: dict[str, Any] = {"goal": g["goal"], "measure": g.get("measure", ""), "track": track, "now": "", "since": "",
                               "value": None, "start": None, "target": target, "unit": ""}
        if track in METRIC_GOALS:
            metric, unit = METRIC_GOALS[track]
            rows = series(db, user, metric)
            row["unit"] = unit
            if rows:
                first = _metric_start(rows, p.starts_on)
                row["value"], row["start"] = rows[-1].value, start if start is not None else first
                diff = round(rows[-1].value - (first or 0), 1)
                row["now"] = f"{fmt.number(rows[-1].value)} {unit}"
                row["since"] = (f"{fmt.signed(diff)} since the program started" if len(rows) > 1 and rows[-1].measured_on > p.starts_on
                                else f"measured {fmt.day_month(rows[-1].measured_on)}")
            elif start is not None:
                row["start"] = start
        elif track == "exercise" and slug:
            row["unit"] = "kg (estimated max)"
            pts = strength_progress.points(db, user, p.starts_on - dt.timedelta(weeks=12), {slug}).get(slug, [])
            lifts = planning.last_lifts(db, user, weeks=52) if lifts is None else lifts
            if (known := lifts.get(slug)):
                row["now"] = planning.last_text(known["sets"])
                row["since"] = f"{names.get(slug, slug)}, {fmt.day_month(known['date'])}"
            if pts:
                row["value"] = pts[-1]["value"]
                row["start"] = start if start is not None else _lift_start(pts, p.starts_on)
            else:
                row["start"] = start
        row |= goal_status(row["value"], row["start"], target, elapsed)
        out.append(row)
    return out


def consistency(db: Session, user: User, weeks: int = 12) -> dict[str, Any]:
    """Planned against done per week and kind of session, oldest week first (moved sessions left out; today and
    later count only once done). `streak`: full weeks in a row, back from last week, with 80 % or more done
    (weeks without a plan neither count nor break it)."""
    today = clock.today()
    first = clock.monday(today) - dt.timedelta(weeks=weeks - 1)
    rows = list(db.scalars(select(PlannedSession).where(
        PlannedSession.user_id == user.id, PlannedSession.date >= first, PlannedSession.date <= today,
        PlannedSession.status != "moved")))
    by_week: dict[dt.date, dict[str, list[int]]] = {first + dt.timedelta(weeks=i): {} for i in range(weeks)}
    for s in rows:
        if s.date == today and s.status != "done":
            continue  # not decided yet
        n = by_week[clock.monday(s.date)].setdefault(s.kind, [0, 0])
        n[0] += 1
        n[1] += s.status == "done"
    out = []
    for monday, kinds in by_week.items():
        planned, done = sum(v[0] for v in kinds.values()), sum(v[1] for v in kinds.values())
        out.append({"week": monday, "planned": planned, "done": done,
                    "kinds": {k: {"planned": v[0], "done": v[1]} for k, v in sorted(kinds.items())}})
    streak = 0
    for w in reversed(out[:-1]):  # this week is not over yet
        if not w["planned"]:
            continue
        if w["done"] < 0.8 * w["planned"]:
            break
        streak += 1
    return {"weeks": out, "streak": streak}


def summary(db: Session, user: User) -> dict[str, Any]:
    """What the coach and MCP get about progress (context `progress`, tool get_progress): the program's goals with
    where they stand, every lift's trend, the strength index and planned against done per week. Summary numbers."""
    idx = strength_progress.index(db, user)
    cons = consistency(db, user)
    goals = [{k: g[k] for k in ("goal", "track", "unit", "value", "start", "target", "pct", "expected", "status")
              if g.get(k) not in (None, "")} for g in program_goals(db, user)]
    lifts = [{"exercise": x["exercise"], "in_program": x["in_program"], "sessions": x["sessions"],
              "last_kg": x["last"], "best_kg": x["best"], "best_date": x["best_date"].isoformat(),
              "kg_per_week": x["kg_per_week"], "status": x["status"], "sessions_since_best": x["sessions_since_best"],
              **({"change_pct": x["change_pct"], "since": x["since"].isoformat()} if "change_pct" in x else {})}
             for x in strength_progress.lifts(db, user, limit=15)]
    return {"goals": goals, "lifts": lifts,
            "strength_index": ({"value": idx["value"], "before": idx["before"], "lifts": idx["lifts"],
                                "since": idx["since"].isoformat(), "of": "program lifts" if idx["program"] else "all lifts"}
                               if idx else {}),
            "consistency": {"streak_weeks": cons["streak"],
                            "weeks": [{"week": w["week"].isoformat(), "planned": w["planned"], "done": w["done"]}
                                      for w in cons["weeks"] if w["planned"] or w["done"]]}}


def _consistency_text(db: Session, user: User, done: int, total: int) -> str:
    if not total:
        return "No sessions yet"
    streak = consistency(db, user)["streak"]
    return f"{done} of {total} in 4 weeks" + (f", {streak} weeks in a row" if streak >= 2 else "")


def goals_view(db: Session, user: User) -> dict[str, Any]:
    done, total = _adherence(db, user)
    return {"programGoals": program_goals(db, user), "goals": _goals(db, user), "muscles": week_targets(db, user), "calendar": _calendar(db, user),
            "consistency": _consistency_text(db, user, done, total),
            "weeks": week_bars(db, user), "streak": consistency(db, user)["streak"], "lifts": lift_lines(db, user),
            "endurance": endurance_progress.view(db, user)}

"""How each lift changes over weeks, from the logged sets: one estimated max per session, its trend, best and stall.

- The estimated max (e1rm) of a session is its best set by Epley: weight x (1 + reps / 30), reps capped at 15.
  Pull-ups, dips and push-ups count the body weight share plus what was added, and only with a body weight.
- A session where the plan had no weight yet (`first`: the user finds the weight on the day) is a "finding"
  session: shown, but never the baseline of a change, so a careful first try does not look like progress.
- Status per lift: rising (a new best in the last sessions and going up), stalled (three sessions or more without
  beating the best before them), falling (clearly below the best and going down), steady otherwise.
- The strength index averages each lift's last value against its baseline (100 = where it started). With a
  program it counts the program's lifts only, from the program's start, so dropped exercises no longer count.

These are descriptions of what was lifted, never a progression rule: the coach decides the next weights.
"""

from __future__ import annotations

import datetime as dt
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Exercise, Metric, PlannedSession, SetLog, User
from app.services import body_weight, clock

WEEKS = 12
STALL_SESSIONS = 3  # sessions in a row without a new best before a lift counts as stalled
FALL_PCT = 5.0  # this far below the best, and going down: falling


def e1rm(weight: float, reps: int) -> float:
    """Estimated one-rep max of one set (Epley), reps capped at 15 where the formula stops meaning much."""
    return weight * (1 + min(reps, 15) / 30) if reps > 1 else weight


def _body_weights(db: Session, user: User) -> list[tuple[dt.date, float]]:
    return [(m.measured_on, m.value) for m in db.scalars(select(Metric).where(
        Metric.user_id == user.id, Metric.metric == body_weight.METRIC).order_by(Metric.measured_on))]


def _body_on(weights: list[tuple[dt.date, float]], day: dt.date) -> float | None:
    before = [w for d, w in weights if d <= day]
    return before[-1] if before else (weights[0][1] if weights else None)


def points(db: Session, user: User, since: dt.date, slugs: set[str] | None = None) -> dict[str, list[dict[str, Any]]]:
    """Per exercise, oldest first: one point per session it was logged in since that day:
    {"date", "value" (e1rm kg), "top" (heaviest weight), "reps" (of the best set), "finding"}."""
    q = select(SetLog).where(SetLog.user_id == user.id, SetLog.done_at >= clock.at(since, 0),
                             SetLog.exercise_slug.is_not(None)).order_by(SetLog.done_at, SetLog.set_number)
    if slugs is not None:
        q = q.where(SetLog.exercise_slug.in_(slugs))
    logs = list(db.scalars(q))
    if not logs:
        return {}
    weights = _body_weights(db, user)
    sessions = {s.id: s for s in db.scalars(select(PlannedSession).where(
        PlannedSession.user_id == user.id, PlannedSession.id.in_({g.session_id for g in logs})))}
    best: dict[tuple[str, int], dict[str, Any]] = {}
    for g in logs:
        slug = g.exercise_slug or ""
        day = clock.local(g.done_at).date()
        body = _body_on(weights, day) if body_weight.share(slug) else None
        if body_weight.share(slug) and not body:
            continue  # added weight alone says nothing about the lift
        load = body_weight.load(slug, g.weight, body)
        if not load or not g.reps:
            continue
        value = e1rm(load, g.reps)
        key = (slug, g.session_id)
        row = best.get(key)
        if row is None:
            s = sessions.get(g.session_id)
            planned = next((x for x in ((s.content or {}).get("exercises") or []) if x.get("id") in
                            (slug, g.planned_exercise_slug)), None) if s else None
            row = best[key] = {"date": day, "value": 0.0, "top": 0.0, "reps": 0,
                               "finding": bool(planned and planned.get("first"))}
        row["top"] = max(row["top"], g.weight or 0)
        if value > row["value"]:
            row["value"], row["reps"] = value, g.reps
    out: dict[str, list[dict[str, Any]]] = {}
    for (slug, _), row in sorted(best.items(), key=lambda kv: (kv[1]["date"], kv[0][1])):
        row["value"] = round(row["value"], 1)
        out.setdefault(slug, []).append(row)
    return out


def _slope_per_week(rows: list[dict[str, Any]]) -> float:
    """Least-squares change of the estimated max in kg a week."""
    if len(rows) < 2:
        return 0.0
    xs = [(r["date"] - rows[0]["date"]).days / 7 for r in rows]
    ys = [r["value"] for r in rows]
    mx, my = sum(xs) / len(xs), sum(ys) / len(ys)
    var = sum((x - mx) ** 2 for x in xs)
    return 0.0 if var == 0 else sum((x - mx) * (y - my) for x, y in zip(xs, ys, strict=True)) / var


def baseline(rows: list[dict[str, Any]]) -> dict[str, Any] | None:
    """The first point that was not a finding session (a lift only ever found has none)."""
    return next((r for r in rows if not r["finding"]), None)


def trend(rows: list[dict[str, Any]]) -> dict[str, Any]:
    """Numbers and status of one lift's points (oldest first)."""
    real = [r for r in rows if not r["finding"]] or rows
    last = rows[-1]
    top = max(rows, key=lambda r: r["value"])
    base = baseline(rows)
    out: dict[str, Any] = {"sessions": len(rows), "last": last["value"], "last_date": last["date"],
                           "best": top["value"], "best_date": top["date"],
                           "kg_per_week": round(_slope_per_week(real), 1) if len(real) >= 3 else 0.0}
    if base is not None and base is not last and base["value"] > 0:
        out["change_kg"] = round(last["value"] - base["value"], 1)
        out["change_pct"] = round(100 * (last["value"] - base["value"]) / base["value"], 1)
        out["since"] = base["date"]
    # sessions since the last new best (a best counts against everything before it)
    since_best, running = 0, 0.0
    for r in real:
        if r["value"] > running + 0.05:
            running, since_best = r["value"], 0
        else:
            since_best += 1
    out["sessions_since_best"] = since_best
    below = 100 * (top["value"] - last["value"]) / top["value"] if top["value"] else 0
    if len(real) < 3:
        out["status"] = "new"
    elif below >= FALL_PCT and out["kg_per_week"] < 0:
        out["status"] = "falling"
    elif since_best >= STALL_SESSIONS:
        out["status"] = "stalled"
    elif since_best == 0 and out["kg_per_week"] > 0:
        out["status"] = "rising"
    else:
        out["status"] = "steady"
    return out


def program_lifts(db: Session, user: User) -> tuple[Any, list[str]]:
    """(the active program or None, the library ids of its rep exercises in program order)."""
    from app.services import programs

    p = programs.active(db, user)
    if p is None:
        return None, []
    slugs: list[str] = []
    for w in programs.all_workouts(p.data):
        for x in w.get("exercises") or []:
            if x.get("exercise") and not x.get("hold_seconds") and x["exercise"] not in slugs:
                slugs.append(x["exercise"])
    return p, slugs


def lifts(db: Session, user: User, weeks: int = WEEKS, limit: int = 20, recent: int = 8) -> list[dict[str, Any]]:
    """Every lift logged in the last weeks with its trend: the program's lifts first (in program order), then
    the rest by how often they were done. Each row has `in_program` and its `recent` last points."""
    since = clock.today() - dt.timedelta(weeks=weeks)
    _, in_program = program_lifts(db, user)
    by_slug = points(db, user, since)
    known = {e.slug: e for e in db.scalars(select(Exercise).where(Exercise.slug.in_(set(by_slug))))} if by_slug else {}
    order = [s for s in in_program if s in by_slug] + sorted(
        (s for s in by_slug if s not in in_program), key=lambda s: -len(by_slug[s]))
    out = []
    for slug in order[:limit]:
        rows = by_slug[slug]
        out.append({"exercise": slug, "name": known[slug].name if slug in known else slug,
                    "family": known[slug].family if slug in known else "", "in_program": slug in in_program,
                    **trend(rows), "points": rows[-recent:]})
    return out


def index(db: Session, user: User) -> dict[str, Any] | None:
    """The strength index: the average of each lift's last estimated max against its baseline, x 100.
    With a program: the program's lifts since its start; without: every lift of the last 12 weeks.
    `before` is the same with each lift's previous point, for the change. None until a lift has two real points."""
    p, in_program = program_lifts(db, user)
    since = p.starts_on if p is not None else clock.today() - dt.timedelta(weeks=WEEKS)
    by_slug = points(db, user, since, set(in_program) if p is not None else None)
    ratios_now, ratios_before = [], []
    for rows in by_slug.values():
        base = baseline(rows)
        real = [r for r in rows if not r["finding"]]
        if base is None or len(real) < 2 or base["value"] <= 0:
            continue
        ratios_now.append(real[-1]["value"] / base["value"])
        ratios_before.append(real[-2]["value"] / base["value"])
    if not ratios_now:
        return None
    return {"value": round(100 * sum(ratios_now) / len(ratios_now), 1),
            "before": round(100 * sum(ratios_before) / len(ratios_before), 1),
            "lifts": len(ratios_now), "since": since, "program": p is not None}


def index_series(db: Session, user: User) -> list[tuple[dt.date, float]]:
    """The strength index over time: its value after each day with a session of one of its lifts. A lift not yet
    repeated counts as 100, so the line starts at 100 and ends at `index`."""
    p, in_program = program_lifts(db, user)
    since = p.starts_on if p is not None else clock.today() - dt.timedelta(weeks=WEEKS)
    real = [[r for r in rows if not r["finding"]] for rows in
            points(db, user, since, set(in_program) if p is not None else None).values()]
    counted = [rows for rows in real if len(rows) >= 2 and rows[0]["value"] > 0]
    out = []
    for day in sorted({r["date"] for rows in counted for r in rows}):
        ratios = []
        for rows in counted:
            until = [r for r in rows if r["date"] <= day]
            ratios.append(until[-1]["value"] / rows[0]["value"] if until else 1.0)
        out.append((day, round(100 * sum(ratios) / len(ratios), 1)))
    return out

"""The training program: several weeks (usually 4-8) agreed with the coach, then every week is filled from it
without an AI call. Only weights move (the coach's next targets after each gym session); a check-in changes one day
and a chat adjustment one week, the program stays. At the end of the period the coach reviews it and suggests the
next one, which the user applies; until then the old program keeps going, so no week is ever empty.

Flow: approach agreed -> `make` (one AI call with the exercise library, saved directly: the structure was agreed)
-> `fill_block` plans every week of it up front; past its end `fill_week` (worker) repeats it. The chat and MCP read it with get_program
and change it with propose_program (confirm-first card, `show` / `accept`). `review` runs once when it ends.
"""
from __future__ import annotations

import datetime as dt
import json
import logging
import re
from collections.abc import Callable
from types import SimpleNamespace
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ai.planner import ToolRejected
from app.models import CoachMessage, Exercise, PlannedSession, PlanWeek, Program, User
from app.services import any_day, body_weight, clock, fmt, recommendation, supersets
from app.services.library import lacking, swap_options
from app.services import profile as profile_svc

log = logging.getLogger(__name__)

KIND = "program_proposal"
DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
CHECK_WEEKS_AHEAD = 104  # the program is checked on a week far ahead, which no logged or planned session touches
ASK_REVIEW = ("My program has ended. Review how it went against its goals and suggest the next program "
              "(propose_program).")


# ---- reading ----------------------------------------------------------------------------------------
def active(db: Session, user: User) -> Program | None:
    return db.scalar(select(Program).where(Program.user_id == user.id, Program.status == "active")
                     .order_by(Program.id.desc()).limit(1))


def ends_on(p: Program) -> dt.date:
    """The first day after the program (a Monday)."""
    return p.starts_on + dt.timedelta(weeks=p.weeks)


def week_number(p: Program, day: dt.date) -> int:
    """1 for the first week; past the end it keeps counting (the program repeats until a new one is applied)."""
    return (clock.monday(day) - p.starts_on).days // 7 + 1


def ended(p: Program, today: dt.date) -> bool:
    return today >= ends_on(p)


def start_monday(today: dt.date) -> dt.date:
    """A program starts this week (from today); on a Sunday the coming week."""
    return clock.monday(today) + dt.timedelta(weeks=1 if today.weekday() == 6 else 0)


def outdated(db: Session, user: User, p: Program) -> bool:
    """An approach agreed after the program was made: the program must be made again from it."""
    prof = profile_svc.get_profile(db, user)
    agreed = (prof.approach or {}).get("accepted_at") if prof else None
    return bool(agreed) and dt.datetime.fromisoformat(agreed) > p.created_at


def week_workouts(data: dict[str, Any], n: int) -> list[dict[str, Any]]:
    """The workouts of program week n: the normal week, with every stage reached so far taking the place of its kind.
    Past the last week the last stage goes on."""
    out = list(data.get("workouts", []))
    for st in sorted(data.get("stages") or [], key=lambda st: st["from_week"]):
        if st["from_week"] <= n:
            out = [w for w in out if w["kind"] != st["kind"]] + st["workouts"]
    return sorted(out, key=lambda w: DAYS.index(w["day"]))


def all_workouts(data: dict[str, Any]) -> list[dict[str, Any]]:
    """Every workout the program has in any week."""
    return [*data.get("workouts", []), *(w for st in data.get("stages") or [] for w in st["workouts"])]


def change_weeks(data: dict[str, Any]) -> list[int]:
    """The weeks in which the program changes, the first one included."""
    return sorted({1, *(st["from_week"] for st in data.get("stages") or [])})


def made_by(p: Program) -> str:
    """Whose program it is, for the coach: one the user chose or wrote is theirs, also without an agreed approach."""
    from app.services import sample_plans

    if not p.data.get("by_you"):
        return "the coach"
    names = [f"{x['name']} ({x['id']})" for x in sample_plans.plans() if x["id"] in (p.data.get("plans") or [])]
    return "the user, who started or changed it in the app" + (f"; it is the sample plan {', '.join(names)}" if names else "")


def to_context(p: Program | None, today: dt.date) -> dict[str, Any]:
    """For every AI call: what the program is, which week it is and when it ends. Details via get_program."""
    if p is None:
        return {}
    d = p.data
    return {"name": p.name, "made_by": made_by(p), "started": p.starts_on.isoformat(), "ends": ends_on(p).isoformat(),
            "week": f"{week_number(p, today)} of {p.weeks}", "split": d.get("split", ""),
            "goals": [g["goal"] + (f" ({g['measure']})" if g.get("measure") else "") for g in d.get("goals", [])],
            "workouts": [f"{w['day']}: {w['title']}" for w in week_workouts(d, week_number(p, today))],
            **({"changes_in_weeks": ", ".join(str(n) for n in change_weeks(d)[1:])} if d.get("stages") else {})}


def target_text(t: dict[str, Any] | None, slug: str) -> str:
    if not t or t.get("weight") is None:
        return ""
    plus = "+" if body_weight.share(slug) > 0 else ""
    if t.get("per_set"):
        from app.services import planning
        return planning.last_text([(st["weight"] or 0, st["reps"]) for st in t["per_set"]], bool(plus))
    return f"{plus}{fmt.number(t['weight'])} kg × {t['reps']}" if t.get("reps") else f"{plus}{fmt.number(t['weight'])} kg"


def brief(db: Session, user: User, p: Program | None) -> dict[str, Any]:
    """The get_program answer: the whole program, the week it is in and the current target weights."""
    if p is None:
        return {"program": None, "note": "No program yet. Agree an approach with the user, then write one with "
                                         "propose_program."}
    today = clock.today()
    data = {k: v for k, v in p.data.items() if k not in ("confirm", "understood", "focus_groups", "by_you")}
    return {"program": data, "made_by": made_by(p), "starts_on": p.starts_on.isoformat(), "ends_on": ends_on(p).isoformat(),
            "week": week_number(p, today), "weeks": p.weeks, "ended": ended(p, today),
            "target_weights": {slug: target_text(t, slug) for slug, t in p.targets.items() if target_text(t, slug)}}


# ---- checking --------------------------------------------------------------------------------------
def week_args(data: dict[str, Any], week_start: dt.date, n: int = 1) -> Any:
    """The program's week n as a propose_week_plan for the week starting `week_start` (validated)."""
    from app.ai.tools import validate_args

    days, workouts = [], week_workouts(data, n)
    for i, name in enumerate(DAYS):
        sessions = [{k: v for k, v in w.items() if k != "day" and v is not None} for w in workouts if w["day"] == name]
        for w in sessions:  # a program's reps per set are a plan's sets without weights
            # (and a hold of a program from before 2026-12-25 may be shorter than the 5 s a plan takes today)
            w["exercises"] = [{k: max(5, v) if k == "hold_seconds" else v for k, v in x.items() if k != "reps_per_set" and v is not None}
                              | ({"per_set": [{"reps": r} for r in x["reps_per_set"]]} if x.get("reps_per_set") else {})
                              for x in w.get("exercises") or []] or None
            if w["exercises"] is None:
                del w["exercises"]
        days.append({"date": (week_start + dt.timedelta(days=i)).isoformat(), "sessions": sessions})
    return validate_args("propose_week_plan", {
        "week_start": week_start.isoformat(), "split": data["split"], "split_reason": data["split_reason"],
        "days": days, "limits": {"rest_days_per_week": data.get("rest_days_per_week")}})


def check(db: Session, user: User, args: Any, today: dt.date) -> None:
    """Validate a propose_program call. Raises ToolRejected listing every problem, worded for the program."""
    from app.services import planning

    problems: list[str] = []
    data = args.model_dump(mode="json", exclude={"confirm"})
    far = start_monday(today) + dt.timedelta(weeks=CHECK_WEEKS_AHEAD)
    for n in change_weeks(data):
        where = f"from week {n}, " if n > 1 else ""
        full = [f"{where}{name}: {count} workouts; at most 3 on one day." for name in DAYS
                if (count := sum(1 for w in week_workouts(data, n) if w["day"] == name)) > 3]
        if n > args.weeks:
            full.append(f"A stage starts in week {n}, but the program has {args.weeks} weeks; leave it out.")
        problems += full
        if full:
            continue
        try:
            planning.check_plan(db, user, week_args(data, far, n), far, must_list=None)
        except ToolRejected as e:
            text = str(e).replace("call propose_week_plan again", "call propose_program again")
            for i, name in enumerate(DAYS):  # the sample week's dates mean weekdays
                d = (far + dt.timedelta(days=i)).isoformat()
                text = text.replace(f"{d} ({fmt.wd(far + dt.timedelta(days=i))})", name).replace(d, name)
            found = [line[2:] for line in text.splitlines() if line.startswith("- ")]
            problems += [where + x for x in found if x not in problems]  # the same one in every stage is said once
    start = start_monday(today)
    end = start + dt.timedelta(weeks=args.weeks)
    for rule in args.exceptions:
        if not today <= rule.date < end:
            problems.append(f"Exception {rule.date} ({rule.why}) is outside the program ({today} to {end - dt.timedelta(days=1)}); "
                            "leave it out.")
    if problems:
        raise ToolRejected("The program was not saved. Fix this and call propose_program again:\n- " + "\n- ".join(problems[:10]))


# ---- filling a week (no AI) --------------------------------------------------------------------------
def _replacement(db: Session, e: Exercise, missing: set[str], taken: set[str]) -> Exercise | None:
    """The closest exercise with equipment the gym has, not one the workout has anyway (`taken`): used when an item was
    marked missing after the program."""
    return next(iter(swap_options(db, e, missing, taken=taken, limit=1)), None)


def _easy(row: dict[str, Any]) -> dict[str, Any]:
    """A hard endurance session made easy: zone 4-5 work becomes zone 2, and the title says so."""
    steps = [{**st, "zone": 2, "target": "easy, you can still talk"} if (st.get("zone") or 0) >= 4 else st
             for st in row["content"]["steps"]]
    return {**row, "title": f"Easy {row['sport'] or 'endurance'}", "content": {**row["content"], "steps": steps}}


def _made_on(p: Program) -> dt.date:
    """The day the program was made; for a changed one the day of the first version (`save`)."""
    return dt.date.fromisoformat(p.data["made_on"]) if p.data.get("made_on") else clock.local(p.created_at).date()


def _rows(db: Session, user: User, p: Program, days: list[dt.date]) -> list[dict[str, Any]]:
    """The program's sessions on these days, with today's weights and the gym's equipment. In a week with dated
    exceptions the workouts of the lost days move to the days that remain (`short_week.place`)."""
    from app.services import planning, short_week

    gym, missing = planning._missing_equipment(db, user)
    lifts = planning.last_lifts(db, user)
    args = week_args(p.data, clock.monday(days[0]), week_number(p, days[0]))
    lib = {e.slug: e for e in db.scalars(select(Exercise))}
    first_week = week_number(p, days[0]) == 1 and p.data.get("ramp_up")
    rules = profile_svc.days_off(db, user) | {dt.date.fromisoformat(r["date"]): r["allow"] for r in p.data.get("exceptions", [])}
    week_start = clock.monday(days[0])
    # A week with exceptions is worked out whole, so filling it again on a later day finds the same places; the days
    # before the program was made take nothing.
    short = any(clock.monday(d) == week_start for d in rules)
    since = min(days[0], max(week_start, _made_on(p))) if short else days[0]
    out: list[dict[str, Any]] = []
    lost: list[dict[str, Any]] = []
    hard_kept = False
    for d in args.days:
        if d.date < since:
            continue
        for s in d.sessions:
            row: dict[str, Any] = {"date": d.date, "kind": s.kind, "sport": s.sport or "", "title": s.title.strip(),
                                   "minutes": s.minutes, "summary": s.summary.strip(),
                                   "gym_id": gym.id if gym and s.kind == "strength" else None}
            if s.kind == "endurance":
                row["minutes"] = sum(st.minutes for st in s.steps)
                row["content"] = {"steps": planning.endurance_steps(s.steps),
                                  "notes": [n.strip() for n in (s.notes or []) if n.strip()]}
                hard = planning._hard(row["content"]["steps"])
                gone = rules.get(d.date) in ("nothing", "stretch")
                if hard and (rules.get(d.date) == "easy" or (first_week and hard_kept)):
                    row = _easy(row)
                hard_kept = hard_kept or (not gone and hard and planning._hard(row["content"]["steps"]))
            else:
                entries = []
                taken = {x.exercise for x in s.exercises}
                for x in s.exercises:
                    e = lib.get(x.exercise)
                    replaces = lacked = None
                    if e is not None and (lacked := lacking(e, missing)):
                        replaces, e = e.slug, _replacement(db, e, missing, taken)
                    if e is None:
                        continue
                    taken.add(e.slug)
                    t = p.targets.get(e.slug) or {}
                    sets = max(2, x.sets - 1) if first_week and x.sets >= 3 else x.sets
                    reps = x.reps if x.hold_seconds else (t.get("reps") or x.reps)
                    item = SimpleNamespace(exercise=e.slug, sets=sets, reps=reps, hold_seconds=x.hold_seconds,
                                           weight_kg=t.get("weight"), why=t.get("why") or x.why, per_set=None,
                                           superset=x.superset)
                    if x.hold_seconds:
                        pass
                    elif t.get("per_set"):  # the coach's next sets, one by one
                        per = t["per_set"][:sets] if first_week else t["per_set"]
                        item.per_set = [SimpleNamespace(reps=st["reps"], weight_kg=st["weight"]) for st in per]
                    elif x.per_set:  # the program's reps per set, at the target (or last) weight
                        item.per_set = [SimpleNamespace(reps=st.reps, weight_kg=None) for st in x.per_set[:sets]]
                    try:
                        entries.append(planning.exercise_entry(db, e, item, lifts, missing))
                    except ToolRejected:  # a target older than the last log that no longer fits: from the log
                        item.weight_kg = None
                        if item.per_set:
                            item.per_set = [SimpleNamespace(reps=st.reps, weight_kg=None) for st in item.per_set]
                        entries.append(planning.exercise_entry(db, e, item, lifts, missing))
                    if replaces:  # the program's own exercise comes back with the equipment (`gyms.fit`)
                        entries[-1] |= {"replaces": replaces, "lacked": lacked}
                row["content"] = {"exercises": supersets.tidy(entries, s.kind)}
                if not entries:
                    continue
            rule = rules.get(d.date)
            if rule == "nothing":
                lost.append(row)
                continue
            if rule == "stretch" and (row["kind"] != "mobility" or row["minutes"] > planning.STRETCH_ON_OFF_DAY_MINUTES):
                lost.append(row)
                continue
            if rule == "easy" and row["kind"] == "strength" and any(
                    planning._sets_by_group(db, [row]).get(m) for m in planning.LEGS):
                lost.append(row)
                continue
            out.append(row)
    if lost:
        prof = profile_svc.get_profile(db, user)
        free = [d.date for d in args.days if d.date >= since and rules.get(d.date) not in ("nothing", "stretch")]
        out = short_week.place(db, user, out, lost, free, {d for d in free if rules.get(d) == "easy"},
                               (prof.availability if prof else {}) or {}, max(1, p.data.get("rest_days_per_week") or 0),
                               bool(first_week))
    return [r for r in out if r["date"] in days]


def fill_week(db: Session, user: User, p: Program, week_start: dt.date, today: dt.date | None = None,
              keep_edited: bool = False) -> dict[str, Any]:
    """Plan the days of that week from today on from the program, replacing sessions not yet started there (what the
    user moved or added by hand stays; with `keep_edited` also what they changed in a session). No AI call. Returns {"saved", "sessions", "week_start"} like a weekly plan."""
    from app.services import planning

    today = today or clock.today()
    days = planning.window(week_start, today)
    if not days:
        return {"saved": False, "sessions": 0, "week_start": week_start.isoformat()}
    rows = _rows(db, user, p, days)
    n = week_number(p, week_start)
    label = f"Week {n} of {p.weeks}" if n <= p.weeks else f"Week {n}, past the planned {p.weeks}: review due"
    args = SimpleNamespace(week_start=week_start, days=[SimpleNamespace(date=d) for d in days],
                           split=p.data.get("split", "")[:64], split_reason=f"{p.name}, {label.lower()}. "
                           + p.data.get("split_reason", ""), understood=None, focus_groups=None)
    return planning.save_plan(db, user, args, rows, today, refill=True, keep_edited=keep_edited)


# ---- weeks changed for once ------------------------------------------------------------------------------
def _applied_changes(db: Session, user: User, today: dt.date) -> list[CoachMessage]:
    """The changes of a single week (a short week, a moved ride) the user applied that still reach today or later."""
    return [m for m in db.scalars(select(CoachMessage).where(CoachMessage.user_id == user.id,
                                                             CoachMessage.payload["kind"].astext == "plan_proposal",
                                                             CoachMessage.payload["status"].astext == "applied"))
            if not m.payload.get("replaced") and any(d["date"] >= today.isoformat() for d in m.payload["args"]["days"])]


def agreed_weeks(db: Session, user: User, today: dt.date | None = None) -> set[dt.date]:
    """The Mondays of the weeks that were agreed with the coach for once, or reworked after a workout was deleted, and
    are not over: changing the program
    leaves them as they are, or the workouts of a short week would be back."""
    from app.services import delete_planned

    today = today or clock.today()
    return {dt.date.fromisoformat(m.payload["args"]["week_start"])
            for m in _applied_changes(db, user, today)} | delete_planned.reworked_weeks(db, user, today)


# ---- saving a program ----------------------------------------------------------------------------------
def save(db: Session, user: User, args: Any, today: dt.date | None = None, change: bool = False) -> Program:
    """Store the program as the active one (an older one is replaced) and plan its weeks from today on. A `change`
    of the program there is leaves the weeks agreed for once (`agreed_weeks`); a new program replaces them too. A
    change also keeps this week's days off that are over, so a workout moved from one of them stays in the week."""
    from app.services import delete_planned
    from app.services.planning import muscle_targets

    today = today or clock.today()
    data = args.model_dump(mode="json", exclude={"confirm"})
    old = active(db, user)
    if change and old is not None:
        named = {r["date"] for r in data["exceptions"]}
        over = [r for r in old.data.get("exceptions", []) if r["date"] not in named
                and clock.monday(today).isoformat() <= r["date"] < today.isoformat()]
        data |= {"made_on": _made_on(old).isoformat(), "exceptions": [*over, *data["exceptions"]]}
    p = Program(user_id=user.id, status="active", name=args.name.strip(), starts_on=start_monday(today),
                weeks=args.weeks, data=data, targets=dict(old.targets) if old else {})
    if old is not None:
        old.status = "replaced"
    db.add(p)
    prof = profile_svc.get_profile(db, user)
    if prof is not None:
        if args.understood and not prof.approach:
            prof.items = [{"label": x.strip()} for x in args.understood if x.strip()]
        if args.focus_groups is not None or not prof.muscle_targets:
            prof.muscle_targets = muscle_targets(list(args.focus_groups or []))
    if not change:
        for m in _applied_changes(db, user, today):
            m.payload = {k: v for k, v in m.payload.items() if k != "undo"} | {"replaced": True}
        delete_planned.forget(db, user, today)
        any_day.drop_rolled(db, user)
    db.commit()
    fill_block(db, user, p, today)
    return p


def block_weeks(p: Program, today: dt.date) -> list[dt.date]:
    """The Mondays of the program's weeks from this week to its last one (none once it has ended)."""
    first = max(p.starts_on, clock.monday(today))
    return [first + dt.timedelta(weeks=i) for i in range((ends_on(p) - first).days // 7)]


def weeks_to_fill(db: Session, user: User, p: Program, today: dt.date) -> list[dt.date]:
    """The program's weeks from this one on, plus weeks already planned after its end (it repeats there)."""
    after = set(db.scalars(select(PlanWeek.week_start).where(
        PlanWeek.user_id == user.id, PlanWeek.week_start >= max(ends_on(p), clock.monday(today)))))
    return sorted(set(block_weeks(p, today)) | after)


def fill_block(db: Session, user: User, p: Program, today: dt.date | None = None, keep_edited: bool = False) -> list[str]:
    """Plan every remaining week of the program up front (no AI), so nobody thinks a week still needs planning.
    Weeks already planned after its end (from an older program) are refilled too: the program repeats there.
    Weights in later weeks follow the coach's targets and the logs as they come in (`refresh_weights`)."""
    today = today or clock.today()
    out, agreed = [], agreed_weeks(db, user, today)
    for week_start in weeks_to_fill(db, user, p, today):
        if week_start in agreed:
            continue
        fill_week(db, user, p, week_start, today, keep_edited)
        out.append(week_start.isoformat())
    return out


def refresh_weights(db: Session, user: User, today: dt.date | None = None, corrected: str | None = None) -> int:
    """Bring the weights of the planned gym sessions after today (without fixed days: also those open now) up to date: the coach's latest target for an
    exercise, else (for one still marked 'find your weight') the last logged weight. Sessions the user changed
    themselves keep their numbers. A weight taken from a log remembers the session it was found in (`found_in`): when
    that one is `corrected` afterwards, it is read again. Returns how many sessions changed."""
    from app.services import planning

    today = today or clock.today()
    p = active(db, user)
    targets = p.targets if p else {}
    lifts = planning.last_lifts(db, user)
    slug_of = {i: slug for i, slug in db.execute(select(PlannedSession.id, PlannedSession.slug).where(
        PlannedSession.id.in_({x["session"] for x in lifts.values()})))}
    changed = 0
    since = today if any_day.on(user) else today + dt.timedelta(days=1)
    for s in db.scalars(select(PlannedSession).where(PlannedSession.user_id == user.id, PlannedSession.date >= since,
                                                     PlannedSession.status == "planned", PlannedSession.kind == "strength")):
        if s.content.get("edited") or planning._started(db, s):
            continue
        entries, touched = [], False
        for x in s.content.get("exercises", []):
            t, known = targets.get(x["id"]) or {}, lifts.get(x["id"])
            if "hold" in x or x.get("bodyweight") and not t:
                entries.append(x)
                continue
            new = dict(x)
            if t.get("weight") is not None:
                new = planning.apply_target(x, t)
            elif (x.get("first") or corrected and x.get("found_in") == corrected) and known and known["top"] > 0:
                new = planning.with_sets({k: v for k, v in x.items() if k != "first"} | {"found_in": slug_of[known["session"]]},
                                         [{**st, "weight": known["top"]} for st in planning.set_list(x)])
            touched = touched or new != x
            entries.append(new)
        if touched:
            s.content = {**s.content, "exercises": entries}
            changed += 1
    db.commit()  # not profile.touch: new weights do not make a week stale
    return changed


def set_target(db: Session, user: User, slug: str, weight: float, reps: int, why: str,
               per_set: list[dict[str, Any]] | None = None) -> None:
    """The coach's next weight for an exercise (and its sets one by one, when they differ): every later week
    takes it (until the next one)."""
    p = active(db, user)
    if p is not None:
        t = {"weight": weight, "reps": reps, "why": why}
        if per_set and any(st != per_set[0] for st in per_set[1:]):
            t["per_set"] = per_set
        p.targets = {**p.targets, slug: t}


def weeks_planned_ahead(db: Session, user: User) -> int:
    """How many weeks after this one have a plan: the Plan screen lets the user browse that far."""
    last = db.scalar(select(PlanWeek.week_start).where(PlanWeek.user_id == user.id)
                     .order_by(PlanWeek.week_start.desc()).limit(1))
    return max(0, (last - clock.monday(clock.today())).days // 7) if last else 0


# ---- the proposal card (chat and MCP) ------------------------------------------------------------------
def card(data: dict[str, Any]) -> dict[str, Any]:
    by_day = [{"day": fmt.WEEKDAYS[DAYS.index(name)],
               "workouts": [f"{w['title']} · {w['minutes']} min" for w in data.get("workouts", []) if w["day"] == name]}
              for name in DAYS]
    later = [{"day": f"From week {st['from_week']}", "workouts": [
        f"{w['title']} · {w['minutes']} min" for w in sorted(st["workouts"], key=lambda w: DAYS.index(w["day"]))]}
        for st in sorted(data.get("stages") or [], key=lambda st: st["from_week"])]
    return {"name": data.get("name", ""), "weeks": data.get("weeks", 0), "summary": data.get("summary", ""),
            "goals": [g["goal"] + (f": {g['measure']}" if g.get("measure") else "") for g in data.get("goals", [])],
            "split": data.get("split", ""), "days": [d for d in [*by_day, *later] if d["workouts"]]}


def pending(db: Session, user: User) -> CoachMessage | None:
    from app.services.coach_ai import _pending
    return _pending(db, user, KIND)


def expand(db: Session, user: User, args: Any) -> Any:
    """Fill in the workouts and stages of the sample plans the coach chose (`from_plans`), next to its own ones."""
    from app.ai.tools import ToolArgumentError, validate_args
    from app.services import planning, sample_plans

    if not args.from_plans:
        for plan in args.plans:
            sample_plans.find(plan)
        return args
    data = args.model_dump(mode="json")
    _, missing = planning._missing_equipment(db, user)
    built = [sample_plans.workouts(db, sample_plans.find(f.plan), f.variant, list(f.days), f.sport, missing) for f in args.from_plans]
    own = [(n, week_workouts(data, n)) for n in change_weeks(data)]
    data["workouts"], data["stages"] = sample_plans.merge([*built, own], args.weeks)
    data |= {"from_plans": None, "plans": [f.plan for f in args.from_plans]}
    try:
        return validate_args("propose_program", data)
    except ToolArgumentError as e:
        raise ToolRejected(str(e)) from e


def show(db: Session, user: User, args: Any) -> dict[str, Any]:
    """Check a proposed program and store it as a pending card (an older one waiting is dropped)."""
    from app.services.coach_ai import _decline_pending

    args = expand(db, user, args)
    check(db, user, args, clock.today())
    data = args.model_dump(mode="json", exclude={"confirm"})
    _decline_pending(db, user, KIND)
    db.add(CoachMessage(user_id=user.id, role="coach", text=f"Proposed program: {data['name']}, {data['weeks']} weeks, "
                        f"{data['split']}", payload={"kind": KIND, "status": "pending", "program": data}))
    db.commit()
    return card(data)


def accept(db: Session, user: User, msg: CoachMessage) -> Program:
    """Save the program the user has seen. It is checked again: days may have passed since it was shown."""
    from app.ai.tools import ToolArgumentError, validate_args
    from app.services.coach_ai import clean

    try:
        args = validate_args("propose_program", msg.payload["program"])
        check(db, user, args, clock.today())
    except (ToolArgumentError, ToolRejected) as e:
        raise ToolRejected(f"That program no longer fits ({clean(str(e), 200)}). Ask the coach for a new one.") from e
    old = active(db, user)
    p = save(db, user, args, change=old is not None and not ended(old, clock.today()))
    msg.payload = {**msg.payload, "status": "applied"}
    db.commit()
    return p


# ---- the AI calls -------------------------------------------------------------------------------------
def _basis(db: Session, user: User, prof: Any) -> list[str]:
    """The sample plans a program request carries in full: those of the agreed approach, else what the app suggests."""
    from app.services import training_base

    chosen = list(((prof.approach if prof else None) or {}).get("plans") or [])
    if chosen:
        return chosen
    hint = training_base.suggestion(db, user)
    return [hint["plan"]] if hint else []


def build_request(db: Session, user: User, today: dt.date, note: str = "", previous: Program | None = None) -> str:
    """What the coach needs to write a program: the days, the gym, the logged weights and the library."""
    from app.services import planning, sample_plans

    p = profile_svc.get_profile(db, user)
    avail = (p.availability if p else {}) or {}
    gym, missing = planning._missing_equipment(db, user)
    lacks = frozenset(e.slug for e in db.scalars(select(Exercise)) if lacking(e, missing)) if missing else frozenset()
    start = start_monday(today)
    weekly = [a for a in profile_svc.own_activities(db, user) if (a.schedule or {}).get("type") == "weekly"]
    once = [a for a in profile_svc.own_activities(db, user) if (a.schedule or {}).get("type") == "once"
            and (a.schedule or {}).get("date", "") >= today.isoformat()]
    body: dict[str, Any] = {
        "task": "Write the user's training program with one propose_program call (confirm true). It starts on "
                f"{start.isoformat()} and every week of it repeats the workouts you list, until a stage changes them.",
        "starts_on": start.isoformat(),
        "days": [{"day": name, "available": bool(avail.get(fmt.WEEKDAYS[i], {}).get("on")),
                  **({"max_minutes": m} if (m := int(avail.get(fmt.WEEKDAYS[i], {}).get("minutes") or 0)) else {}),
                  "own_activities": [{"title": a.title, "minutes": a.minutes, "intensity": a.intensity, "loads": a.loads}
                                     for a in weekly if fmt.WEEKDAYS[i] in a.schedule.get("days", [])]}
                 for i, name in enumerate(DAYS)],
        "own_activities_on_dates": [{"date": a.schedule["date"], "title": a.title, "minutes": a.minutes,
                                     "intensity": a.intensity} for a in once],
        "last_logged_sets": {slug: {"date": v["date"].isoformat(), "sets": planning.last_text(v["sets"], body_weight.share(slug) > 0)}
                             for slug, v in planning.last_lifts(db, user).items()},
        "gym": {"name": gym.name if gym else "", "missing_equipment": sorted(missing)},
        "note_from_user": note,
        "sample_plans": sample_plans.coach_index(),
        "sample_plans_in_full": [sample_plans.coach_view(x, lacks) for x in _basis(db, user, p)],
        "exercise_library": planning.catalogue(db, missing, user.id),
    }
    if previous is not None:
        body["previous_program"] = brief(db, user, previous)
        body["how_it_went"] = review_facts(db, user, previous, today)
    return json.dumps(body, ensure_ascii=False)


def review_facts(db: Session, user: User, p: Program, today: dt.date) -> dict[str, Any]:
    """Summaries for the review: sessions planned and done in the period, and the first and last logged sets
    of each exercise in it. No raw data."""
    from app.models import PlannedSession, SetLog

    rows = list(db.scalars(select(PlannedSession).where(PlannedSession.user_id == user.id,
                                                       PlannedSession.date >= p.starts_on, PlannedSession.date < today)))
    by_kind: dict[str, list[int]] = {}
    for s in rows:
        n = by_kind.setdefault(s.kind, [0, 0])
        n[0] += 1
        n[1] += s.status == "done"
    first: dict[str, str] = {}
    last: dict[str, str] = {}
    for g in db.scalars(select(SetLog).where(SetLog.user_id == user.id, SetLog.done_at >= clock.at(p.starts_on, 0),
                                             SetLog.exercise_slug.is_not(None)).order_by(SetLog.done_at)):
        text = f"{fmt.number(g.weight or 0)} kg × {g.reps or 0}"
        first.setdefault(g.exercise_slug, text)
        last[g.exercise_slug] = text
    return {"sessions_planned_and_done": {k: {"planned": v[0], "done": v[1]} for k, v in by_kind.items()},
            "sets_first_and_last": {k: {"first": first[k], "last": last[k]} for k in first}}


def make(db: Session, user: User, note: str = "", step: Callable[[int], None] = lambda _: None) -> Program:
    """One AI call: the coach writes the program from the agreed approach and saves it (the structure was agreed).
    `step` hears where it is (planning.PROGRAM_STEPS); a refused program goes back to writing."""
    from app.config import get_settings
    from app.services import coach_ai
    from app.services.approach import system_prompt
    from app.ai.tools import tool_defs

    today = clock.today()
    made: list[Program] = []

    def propose_program(a: Any) -> dict[str, Any]:
        step(2)
        try:
            a = expand(db, user, a)
            check(db, user, a, today)
        except ToolRejected:
            step(1)
            raise
        step(3)
        made.append(save(db, user, a, today))
        return {"saved": True}

    request = build_request(db, user, today, note)
    step(1)
    coach_ai._run(db, user, "program", request, {"propose_program": propose_program},
                  system=system_prompt("program"), timeout=get_settings().ai_plan_timeout_seconds,
                  tools=tool_defs(["propose_program"]), max_rounds=5, max_invalid_rounds=4, max_tokens=32000,
                  stop_after=frozenset({"propose_program"}))
    if not made:
        raise coach_ai.AiUnavailable("The coach answered without a program, so nothing was saved. Try again.")
    return made[-1]


def review(db: Session, user: User) -> bool:
    """At the end of the period, once: the coach looks at how it went and suggests the next program as a card in
    the chat. The old program keeps going until the user applies it. Returns True when a card was shown."""
    from app.config import get_settings
    from app.services import coach_ai
    from app.services.approach import system_prompt
    from app.ai.tools import tool_defs

    p = active(db, user)
    today = clock.today()
    if p is None or not ended(p, today) or p.review_at is not None or pending(db, user) is not None:
        return False
    p.review_at = clock.now()  # once, even if the call fails: the user can ask in the chat
    db.commit()
    shown: list[dict[str, Any]] = []

    def propose_program(a: Any) -> dict[str, Any]:
        shown.append(show(db, user, a))
        return {"shown_to_user": True}

    res = coach_ai._run(db, user, "program_review", build_request(db, user, today, previous=p),
                        {"propose_program": propose_program}, system=system_prompt("program_review"),
                        timeout=get_settings().ai_plan_timeout_seconds, tools=tool_defs(["propose_program"]),
                        max_rounds=5, max_invalid_rounds=4, max_tokens=32000)
    if not shown:
        return False
    text = re.sub(r"\s+", " ", res.text).strip()[:600] or shown[-1]["summary"]
    db.add(CoachMessage(user_id=user.id, role="user", text=ASK_REVIEW))
    db.add(CoachMessage(user_id=user.id, role="coach", text=text))
    db.commit()
    return True


def _recommendation(db: Session, user: User, workouts: list[dict[str, Any]], lib: dict[str, Exercise]) -> dict[str, Any]:
    """How far this week of the program, with the user's own weekly activities, goes toward the Swiss recommendation."""
    counted = recommendation.minutes(workouts)
    for a in profile_svc.own_activities(db, user):
        if (a.schedule or {}).get("type") == "weekly":
            counted += a.minutes * recommendation.PER_INTENSITY.get(a.intensity, 1) * len(a.schedule.get("days", []))
    days = {w["day"] for w in workouts if w["kind"] == "strength" and len(recommendation.LARGE & {
        m for x in w.get("exercises") or [] if (e := lib.get(x["exercise"])) for m in (e.primary_muscles or [])[:1]}) >= 2}
    return recommendation.view(counted, len(days))


# ---- the Program screen ------------------------------------------------------------------------------
def view(db: Session, user: User) -> dict[str, Any]:
    """GET /api/program: the active program as the Program screen shows it, or {"program": None}."""
    p = active(db, user)
    if p is None:
        return {"program": None}
    today = clock.today()
    d, n = p.data, week_number(p, today)
    slugs = {x["exercise"] for w in all_workouts(d) for x in w.get("exercises") or []}
    lib = {e.slug: e for e in db.scalars(select(Exercise).where(Exercise.slug.in_(slugs)))} if slugs else {}
    lifts = None
    this_week = week_workouts(d, n)

    def exercise(x: dict[str, Any]) -> dict[str, Any]:
        nonlocal lifts
        from app.services import planning
        e = lib.get(x["exercise"])
        t = target_text(p.targets.get(x["exercise"]), x["exercise"])
        if not t and e is not None and planning.takes_weight(e):
            lifts = planning.last_lifts(db, user) if lifts is None else lifts
            known = lifts.get(x["exercise"])
            t = f"last {planning.last_text(known['sets'], body_weight.share(x['exercise']) > 0)}" if known else "find your weight"
        dose = (f"{x['sets']} × {x['hold_seconds']} s" if x.get("hold_seconds") else
                f"{x['sets']} sets: {', '.join(str(r) for r in x['reps_per_set'])}" if x.get("reps_per_set") else
                f"{x['sets']} × {x.get('reps')}")
        return {"id": x["exercise"], "name": e.name if e else x["exercise"], "dose": dose, "weight": t, "why": x["why"],
                **({"sets": x["sets"]} | supersets.mark(x) if x.get("superset") else {})}

    def workout(w: dict[str, Any]) -> dict[str, Any]:
        out = {"kind": w["kind"], "title": w["title"], "minutes": w["minutes"], "summary": w.get("summary", "")}
        if w.get("sport"):
            out["sport"] = w["sport"]
        if w.get("exercises"):
            out["exercises"] = [exercise(x) for x in w["exercises"]]
        if w.get("steps"):
            out["steps"] = [{"label": st.get("label") or st.get("kind", "").capitalize(), "minutes": st["minutes"],
                             "zone": st["zone"], "target": st.get("target") or ""} for st in w["steps"]]
            out["notes"] = w.get("notes") or []
        return out

    last_day = ends_on(p) - dt.timedelta(days=1)
    return {"program": {
        "name": p.name, "summary": d.get("summary", ""),
        # this week was changed for once with the coach: a change of the program leaves it alone
        "weekAgreed": clock.monday(today) in agreed_weeks(db, user, today),
        "period": f"{fmt.day_month(p.starts_on)} – {fmt.day_month(last_day)}",
        "startsOn": p.starts_on.isoformat(), "endsOn": last_day.isoformat(),
        "week": n, "weeks": p.weeks, "ended": ended(p, today), "reviewPending": pending(db, user) is not None,
        "goals": [{"goal": g["goal"], "measure": g.get("measure", "")} for g in d.get("goals", [])],
        "split": d.get("split", ""), "splitReason": d.get("split_reason", ""), "progression": d.get("progression", ""),
        "restDays": d.get("rest_days_per_week"),
        "days": [{"day": fmt.WEEKDAYS[i], "workouts": [workout(w) for w in this_week if w["day"] == name]}
                 for i, name in enumerate(DAYS)],
        # what changes later (a stage): only the kinds that change, day by day
        "later": [{"week": k, "workouts": [{"day": fmt.WEEKDAYS[DAYS.index(w["day"])], **workout(w)}
                                           for st in d.get("stages") or [] if st["from_week"] == k
                                           for w in sorted(st["workouts"], key=lambda w: DAYS.index(w["day"]))]}
                  for k in change_weeks(d) if k > max(n, 1)],
        "recommendation": _recommendation(db, user, this_week, lib),
        "exceptions": [{"date": f"{fmt.wd(dt.date.fromisoformat(r['date']))} {fmt.day_month(dt.date.fromisoformat(r['date']))}",
                        "allow": {"nothing": "No training", "stretch": "Only a short stretch",
                                  "easy": "Easy day"}[r["allow"]], "why": r["why"]}
                       for r in d.get("exceptions", []) if r["date"] >= today.isoformat()],
    }}


# ---- the program block (Plan screen) ------------------------------------------------------------------------
def block_view(db: Session, user: User, week_start: dt.date) -> dict[str, Any] | None:
    """The program block the Plan screen shows above a week: which week of how many and how many are done.
    None for a week outside the active program. (How lifts and fitness changed is on Progress.)"""
    p = active(db, user)
    today = clock.today()
    if p is None or week_start < p.starts_on:
        return None
    n, current = week_number(p, week_start), min(week_number(p, today), p.weeks + 1)
    return {"name": p.name, "week": n, "weeks": p.weeks, "done": max(0, min(p.weeks, current - 1)),
            "current": current if current <= p.weeks else 0, "past": n > p.weeks}


# ---- a program the user writes themselves (no AI) -------------------------------------------------------
KIND_WORDS = {"strength": "gym", "mobility": "stretching", "endurance": "endurance"}


def draft_view(db: Session, user: User) -> dict[str, Any]:
    """GET /api/program/draft: the active program as the editor needs it (raw numbers, exercise names), or
    {"program": None}. Works for a program the coach wrote too: the user can change it."""
    p = active(db, user)
    if p is None:
        return {"program": None}
    d = p.data
    this_week = week_workouts(d, week_number(p, clock.today()))
    slugs = {x["exercise"] for w in this_week for x in w.get("exercises") or []}
    lib = {e.slug: e for e in db.scalars(select(Exercise).where(Exercise.slug.in_(slugs)))} if slugs else {}
    workouts = []
    for w in this_week:
        out = {"day": w["day"], "kind": w["kind"], "title": w["title"], "minutes": w["minutes"], "sport": w.get("sport") or "",
               "exercises": [], "steps": []}
        for x in w.get("exercises") or []:
            e = lib.get(x["exercise"])
            out["exercises"].append({"id": x["exercise"], "name": e.name if e else x["exercise"],
                                     "logging": e.logging if e else "weight_reps", "sets": x["sets"],
                                     "reps": x.get("reps"), "seconds": x.get("hold_seconds"), **supersets.mark(x)})
        for st in w.get("steps") or []:
            out["steps"].append({"kind": st.get("kind", "work"), "minutes": st["minutes"], "zone": st["zone"]})
        workouts.append(out)
    return {"program": {"name": p.name, "weeks": p.weeks, "goals": [g["goal"] for g in d.get("goals", []) if g.get("goal")],
                        "byYou": bool(d.get("by_you")),
                        "weekOfBlock": week_number(p, clock.today()), "workouts": workouts}}


CHANGED_WEEK = "You changed the week. Before: "


def split_text(workouts: list[dict[str, Any]]) -> str:
    kinds = [w["kind"] for w in workouts]
    return ", ".join(f"{kinds.count(k)} {KIND_WORDS[k]}" for k in ("strength", "endurance", "mobility") if k in kinds)


# ---- one workout of the running program changed by hand (services/by_hand.py) -----------------------------
def find_workout(workouts: list[dict[str, Any]], day: dt.date, kind: str, title: str) -> dict[str, Any] | None:
    """The program's workout a planned session came from: by day and title; a title can differ (an easy version in the
    first week), and a day (a week with days off)."""
    same = [w for w in workouts if w["kind"] == kind]
    on_day = [w for w in same if w["day"] == DAYS[day.weekday()]]
    named = [w for w in same if w["title"].strip().lower() == title.strip().lower()]
    return next((w for w in on_day if w in named), None) or (on_day[0] if len(on_day) == 1 else None) or (
        named[0] if len(named) == 1 else None)


def move_workout(data: dict[str, Any], day: dt.date, kind: str, title: str, to: str | None) -> bool:
    """That workout on another weekday (None: left out) in every week, the later stages included. Changes `data`."""
    moved = False
    for holder in (data, *(data.get("stages") or [])):
        w = find_workout(holder["workouts"], day, kind, title)
        if w is None:
            continue
        moved = True
        holder["workouts"] = [x for x in holder["workouts"] if x is not w] + ([w | {"day": to}] if to else [])
    return moved


def change(db: Session, user: User, p: Program, data: dict[str, Any], today: dt.date) -> None:
    """Store the changed program and plan its weeks again, except what the user changed in single weeks. The program
    stays the same one: its start, weeks and goals do not move."""
    for n in change_weeks(data):
        workouts = week_workouts(data, n)
        if not workouts:
            raise ToolRejected("The program needs at least one workout.")
        for name in DAYS:
            if sum(w["day"] == name for w in workouts) > 3:
                raise ToolRejected(f"{fmt.WEEKDAYS_LONG[DAYS.index(name)]} already has three workouts.")
    if sorted(w["kind"] for w in data["workouts"]) != sorted(w["kind"] for w in p.data["workouts"]):
        data["split"] = split_text(data["workouts"])[:60]
        data["split_reason"] = (CHANGED_WEEK + data.get("split_reason", "").removeprefix(CHANGED_WEEK))[:400]
    p.data = data
    db.commit()
    fill_block(db, user, p, today, keep_edited=True)


def _old_workout(w: dict[str, Any], old: list[dict[str, Any]]) -> dict[str, Any] | None:
    """The workout of the program before that `w` came from: same kind, with the same title or on the same day."""
    same = [o for o in old if o["kind"] == w["kind"]]
    for fits in (lambda o: o["title"] == w["title"] and o["day"] == w["day"], lambda o: o["title"] == w["title"],
                 lambda o: o["day"] == w["day"]):
        if (found := next((o for o in same if fits(o)), None)) is not None:
            return found
    return None


def _keep_texts(workouts: list[dict[str, Any]], old: list[dict[str, Any]]) -> None:
    """The editor knows only numbers. Put back what the coach wrote about each workout, exercise and step that is
    still there, and reps that differ per set where the user left sets and reps as they were."""
    whys = {x["exercise"]: x["why"] for o in old for x in o.get("exercises") or [] if (x.get("why") or "").strip()}
    for w in workouts:
        o = _old_workout(w, old)
        if o is not None:
            w["summary"] = o.get("summary") or ""
            if w["kind"] == "endurance" and o.get("notes"):
                w["notes"] = o["notes"]
        before = {x["exercise"]: x for x in (o or {}).get("exercises") or []}
        for x in w.get("exercises") or []:
            was = before.get(x["exercise"], {})
            x["why"] = (was.get("why") or "").strip() or whys.get(x["exercise"], x["why"])
            if was.get("reps_per_set") and (was["sets"], was.get("reps")) == (x["sets"], x.get("reps")):
                x["reps_per_set"] = was["reps_per_set"]
        steps = list((o or {}).get("steps") or [])
        for st in w.get("steps") or []:
            alike = [q for q in steps if (q.get("kind", "work"), q["zone"]) == (st["kind"], st["zone"])]
            q = next((q for q in alike if q["minutes"] == st["minutes"]), alike[0] if alike else None)
            if q is None:
                continue
            steps.remove(q)
            for key in ("label", "target"):  # a text that names the old length is wrong once the length changed
                if q.get(key) and (q["minutes"] == st["minutes"] or not re.search(rf"\b{q['minutes']}\b", q[key])):
                    st[key] = q[key]


def _own_goals(goals: list[str] | None, old: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The goals the user left in the editor. One with the same words keeps its measure and numbers; None (the
    editor did not send any) keeps them all."""
    from app.ai.tools import ProgramGoal

    known = {g["goal"]: {k: v for k, v in g.items() if k in ProgramGoal.model_fields} for g in old if g.get("goal")}
    texts = list(known) if goals is None else list(dict.fromkeys(g.strip() for g in goals if g.strip()))
    return [known.get(t, {"goal": t}) for t in texts] or [{"goal": "Train the week you planned"}]


def _later_stages(was: dict[str, Any], now: int, weeks: int, before: list[dict[str, Any]],
                  workouts: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The editor shows the week the program is in, so that week becomes the normal one and the stages already reached
    are in it. Later stages stay, on the days the user moved the workouts to; those of a kind that was removed go."""
    out = []
    for st in was.get("stages") or []:
        old_days = sorted({w["day"] for w in before if w["kind"] == st["kind"]}, key=DAYS.index)
        new_days = sorted({w["day"] for w in workouts if w["kind"] == st["kind"]}, key=DAYS.index)
        if not now < st["from_week"] <= weeks or not new_days:
            continue
        moved = dict(zip(old_days, new_days, strict=True)) if len(old_days) == len(new_days) else {}
        out.append({**st, "workouts": [{**w, "day": moved.get(w["day"], w["day"])} for w in st["workouts"]]})
    return out


def save_own(db: Session, user: User, body: Any, today: dt.date | None = None) -> Program:
    """Save the program the user wrote in the editor as the active one and plan its weeks (no AI). When it changes
    the active program, everything the editor does not show stays: the coach's reasons, how the goals are measured,
    how it progresses, days off.
    Checked like the coach's: the library (the user's own exercises included), the shape of each workout, at most
    three a day. The user's own days and time limits are not checked: it is their plan. Changing the active
    program keeps its start, so the week count goes on; a new one starts this Monday."""
    from app.ai.tools import ToolArgumentError, validate_args

    today = today or clock.today()
    problems: list[str] = []
    slugs = {x.id for w in body.workouts for x in w.exercises}
    lib = {e.slug: e for e in db.scalars(select(Exercise).where(
        Exercise.slug.in_(slugs), (Exercise.owner_id.is_(None)) | (Exercise.owner_id == user.id)))} if slugs else {}
    problems += [f"Unknown exercise {s}." for s in sorted(slugs - set(lib))]
    for name in DAYS:
        if sum(1 for w in body.workouts if w.day == name) > 3:
            problems.append(f"{name.capitalize()}: at most 3 workouts on one day.")
    workouts = []
    for w in body.workouts:
        item: dict[str, Any] = {"day": w.day, "kind": w.kind, "title": w.title.strip() or KIND_WORDS[w.kind].capitalize(),
                                "minutes": w.minutes, "summary": ""}
        if w.kind == "endurance":
            item["sport"] = w.sport or "other"
            item["steps"] = [{"kind": st.kind, "zone": st.zone, "minutes": st.minutes} for st in w.steps]
            if not w.steps:
                problems.append(f"{item['title']} ({w.day}): add at least one step.")
        else:
            item["exercises"] = []
            for x in w.exercises:
                e = lib.get(x.id)
                timed = e is not None and e.logging == "seconds"
                item["exercises"].append({"exercise": x.id, "sets": x.sets, "why": "-",
                                          **({"hold_seconds": max(5, x.seconds or (e.defaults or {}).get("seconds") or 30)}
                                             if timed else {"reps": x.reps or 10}),
                                          "superset": x.superset})
            item["exercises"] = supersets.tidy(item["exercises"], w.kind)
            if not w.exercises:
                problems.append(f"{item['title']} ({w.day}): add at least one exercise.")
        workouts.append(item)
    if not workouts:
        problems.append("Add at least one workout.")
    if problems:
        raise ToolRejected("\n".join(problems[:10]))
    old = active(db, user)
    was = old.data if old is not None and body.keep_start else {}
    now = week_number(old, today) if was else 1
    before = week_workouts(was, now)
    _keep_texts(workouts, before)
    kinds = sorted(w["kind"] for w in workouts)
    split = split_text(workouts)
    reason = was.get("split_reason") or "Set up by you."
    if was and kinds == sorted(w["kind"] for w in before):
        split = was.get("split") or split
    elif was and reason != "Set up by you.":
        reason = CHANGED_WEEK + reason.removeprefix(CHANGED_WEEK)
    try:
        args = validate_args("propose_program", {
            "name": body.name.strip() or "Your program", "weeks": body.weeks,
            "summary": was.get("summary") or "Your own program.", "goals": _own_goals(body.goals, was.get("goals", [])),
            "split": split[:60], "split_reason": reason[:400],
            "progression": was.get("progression") or "You decide the weights; the app shows last time.",
            "rest_days_per_week": was.get("rest_days_per_week"), "ramp_up": bool(was.get("ramp_up")),
            "exceptions": was.get("exceptions") or [], "workouts": workouts,
            "stages": _later_stages(was, now, body.weeks, before, workouts), "plans": was.get("plans") or [], "confirm": True})
    except ToolArgumentError as err:
        raise ToolRejected(str(err).split("\n", 1)[-1]) from err
    for w in args.workouts:  # no reason known for an exercise: a blank one (stripped to "") shows none
        for x in w.exercises or []:
            if x.why == "-":
                x.why = " "
    p = save(db, user, args, today, change=bool(was))
    p.data = {**p.data, "by_you": True, **{k: was[k] for k in ("understood", "focus_groups") if was.get(k)}}
    if old is not None and body.keep_start and ends_on(old) > today:
        p.starts_on = old.starts_on
    db.commit()
    fill_block(db, user, p, today)
    return p

"""The plan changed by hand, without the coach (owner, 2026-12-26: what is a few taps should not need a chat).

- `move`: a workout on another day, this week only or every week of the program.
- `every_week`: what the user changed in one session (exercises, sets, steps) goes into the program.
- `training_day`: a weekday switched on or off, and where the program's workouts of that day go.
- `mark_days_off`: a holiday, a trip, ill: these dates stay free and the week is fitted around them (`short_week.fit`).
- `train_now`: a workout on top of the plan, today.

Each answers {"message", "undo"}; `undo` puts back what the last one changed (`profiles.last_change`). In a session's
content `planned_on` is the day the program has the workout on, `extra` one that is no part of it (planning.planned_on).
"""
from __future__ import annotations

import datetime as dt
import secrets
from copy import deepcopy
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ai.planner import ToolRejected
from app.models import Exercise, OwnActivity, PlannedSession, PlanWeek, Profile, Program, User
from app.services import any_day, clock, fmt, planning, programs, short_week, supersets, training
from app.services import profile as profile_svc
from app.services.plan import NotFound, _detail, find_session
from app.services.training import Conflict

LONGEST_DAYS_OFF = 60


# ---- undo ---------------------------------------------------------------------------------------------------
def _profile(db: Session, user: User) -> Profile:
    p = profile_svc.get_profile(db, user)
    if p is None:
        p = Profile(user_id=user.id, availability={}, about={})
        db.add(p)
        db.flush()
    return p


def _snapshots(db: Session, user: User, mondays: list[dt.date]) -> list[dict[str, Any]]:
    today = clock.today()
    return [planning.snapshot(db, user, m, days) for m in mondays if (days := planning.window(m, today))]


def _remember(db: Session, user: User, mondays: list[dt.date], program: Program | None = None, days: bool = False) -> str:
    """Everything the change is about to touch, for `undo`. Returns the id to undo it with."""
    prof = _profile(db, user)
    prof.last_change = {
        "id": secrets.token_hex(6), "weeks": _snapshots(db, user, mondays),
        "program": {"id": program.id, "data": program.data} if program else None,
        "days": {"availability": prof.availability or {},
                 "changed_at": prof.changed_at.isoformat() if prof.changed_at else None} if days else None}
    return prof.last_change["id"]


def undo(db: Session, user: User, change_id: str) -> None:
    prof = _profile(db, user)
    was = prof.last_change
    if not was or was["id"] != change_id:
        raise Conflict("Something else changed since, so this can no longer be undone.")
    prof.last_change = None
    if was["days"]:
        at = was["days"]["changed_at"]
        prof.availability, prof.changed_at = was["days"]["availability"], dt.datetime.fromisoformat(at) if at else None
    if was["program"]:
        p = programs.active(db, user)
        if p is None or p.id != was["program"]["id"]:
            raise Conflict("The program changed since, so this can no longer be undone.")
        p.data = was["program"]["data"]
        db.commit()
        programs.fill_block(db, user, p, keep_edited=True)
    for snap in was["weeks"]:
        planning.restore(db, user, snap)
    if was.get("amounts"):
        any_day.undo_amounts(db, user, was["amounts"])
    db.commit()


# ---- one workout on another day -------------------------------------------------------------------------------
def _open(db: Session, user: User, slug: str) -> PlannedSession:
    s = find_session(db, user, slug)
    if training.is_done(db, s):
        raise Conflict("This workout is done, so it cannot be changed any more.")
    if planning._started(db, s):
        raise Conflict("This session has started. Finish or stop it first.")
    return s


def _program_of(db: Session, user: User, s: PlannedSession) -> Program:
    p = programs.active(db, user)
    if p is None or s.date < p.starts_on or (s.content or {}).get("extra"):
        raise Conflict("This workout is not from a program, so there is no every week for it.")
    return p


def _moved(s: PlannedSession, day: dt.date, plan_day: dt.date) -> None:
    """The session stands on `day` for the workout the program has on `plan_day`."""
    s.date = day
    s.content = {k: v for k, v in (s.content or {}).items() if k != "planned_on"} | (
        {"planned_on": plan_day.isoformat()} if day != plan_day else {})


def move(db: Session, user: User, slug: str, day: dt.date, every: bool) -> dict[str, str]:
    s = _open(db, user, slug)
    monday, today = clock.monday(s.date), clock.today()
    if day not in planning.window(monday, today):
        raise Conflict("Pick a day of the same week, from today on.")
    was = planning.planned_on(s)
    if not every:
        change = _remember(db, user, [monday])
        _moved(s, day, was)
        db.commit()
        return {"message": f"{s.title}: now on {fmt.wd_long(day)}.", "undo": change}
    p = _program_of(db, user, s)
    data = deepcopy(p.data)
    if not programs.move_workout(data, was, s.kind, s.title, programs.DAYS[day.weekday()]):
        raise Conflict("Your program has no such workout any more. Move it for this week only.")
    change = _remember(db, user, [monday], p)
    s.date, s.content = day, {**(s.content or {}), "planned_on": day.isoformat()}  # it keeps its id while the week is filled
    _change_program(db, user, p, data)
    _moved(s, day, day)
    db.commit()
    return {"message": f"{s.title}: every {fmt.wd_long(day)} from now on.", "undo": change}


def _change_program(db: Session, user: User, p: Program, data: dict[str, Any]) -> None:
    try:
        programs.change(db, user, p, data, clock.today())
    except ToolRejected as err:
        db.rollback()
        raise Conflict(str(err)) from err


# ---- a change of one session for every week --------------------------------------------------------------------
def _program_item(x: dict[str, Any], why: str) -> dict[str, Any]:
    """A session's exercise as the program keeps it: without weights, they follow the logs."""
    item: dict[str, Any] = {"exercise": x["id"], "sets": x["sets"], "why": why or " "}
    if x.get("seconds"):
        return item | {"hold_seconds": x["seconds"]}
    reps = [st["reps"] for st in planning.set_list(x)]
    return item | {"reps": x.get("reps") or 10} | ({"reps_per_set": reps} if len(set(reps)) > 1 else {})


def _dose(x: dict[str, Any]) -> list[Any]:
    return [x.get("sets"), x.get("seconds"), [st["reps"] for st in planning.set_list(x)]]


def source(db: Session, user: User, s: PlannedSession) -> tuple[Program, dict[str, Any]] | None:
    """The program and its workout this session came from, or None."""
    p = programs.active(db, user)
    if p is None or s.date < p.starts_on or (s.content or {}).get("extra"):
        return None
    was = planning.planned_on(s)
    w = programs.find_workout(programs.week_workouts(p.data, programs.week_number(p, was)), was, s.kind, s.title)
    return (p, w) if w else None


def _merged(db: Session, user: User, p: Program, w: dict[str, Any], s: PlannedSession, only: str | None) -> list[dict[str, Any]]:
    """The workout's exercises with only what the user changed in the session (`only`: with nothing but the swap of that
    exercise, so a session made shorter for today stays that for today): what the app itself changed there
    (equipment the gym lacks, a gentle first week, exercises carried over from a lost day) stays out of the program."""
    monday = clock.monday(planning.planned_on(s))
    rows = programs._rows(db, user, p, [monday + dt.timedelta(days=i) for i in range(7)])
    row = next((r for r in rows if r["kind"] == s.kind and r["title"].lower() == w["title"].strip().lower()), None)
    if row is None:
        raise Conflict("This workout has no place in its week, so the change stays in this session.")
    planned = {x["id"]: x for x in row["content"]["exercises"]}
    items = {x["exercise"]: x for x in w["exercises"]}
    # an exercise replaced for missing equipment stands in the row under another id, at the same place
    for x, item in zip(row["content"]["exercises"], w["exercises"], strict=False):
        items.setdefault(x["id"], item)
    def swapped(x: dict[str, Any]) -> dict[str, Any] | None:
        slug = ((s.content.get("swaps") or {}).get(x["id"]) or {}).get("slug")
        to = db.get(Exercise, slug) if slug else None
        return to and _program_item({"id": slug, "sets": x["sets"], "seconds": planning.hold_seconds(to, None, None),
                                     "reps": x.get("reps")}, "")

    if only:
        was = items.get(only)
        new = swapped({"id": only, "sets": was["sets"], "reps": was.get("reps")}) if was else None
        if new is None or any(i["exercise"] == new["exercise"] for i in w["exercises"]):
            raise Conflict("Your program cannot take this swap over, so it stays in this session.")
        return [new | supersets.mark(was) if i is was else i for i in w["exercises"]]
    out = []
    for x in s.content.get("exercises", []):
        have = {o["exercise"] for o in out}
        new = swapped(x)
        if new and new["exercise"] not in have:
            out.append(new)
        elif x["id"] in items and x["id"] in planned:
            same = _dose(x) == _dose(planned[x["id"]])
            out.append(items[x["id"]] if same else _program_item(x | {"id": items[x["id"]]["exercise"]}, items[x["id"]]["why"]))
        elif x["id"] not in planned:
            out.append(_program_item(x, x.get("why", "")[:200]))
    # which ones are done in turns is the session's, also where nothing else changed
    marks = {((s.content.get("swaps") or {}).get(x["id"]) or {}).get("slug") or items.get(x["id"], {}).get("exercise") or x["id"]:
             x.get("superset") for x in s.content.get("exercises", [])}
    return supersets.tidy([x | {"superset": marks.get(x["exercise"])} for x in out], s.kind)


def can_repeat(db: Session, user: User, s: PlannedSession) -> bool:
    """The user changed this session and the program does not know it yet."""
    c = s.content or {}
    swapped = any(x.get("slug") for x in (c.get("swaps") or {}).values())  # one typed by name is in no library
    was = c.get("as_planned")
    changed = c.get("edited") and (was is None or [training.amount(x, weight=False) for x in c.get("steps") or c["exercises"]]
                                   != [training.amount(x, weight=False) for x in was])  # weights follow the logs
    return bool(changed or swapped) and not c.get("in_program") and source(db, user, s) is not None


def every_week(db: Session, user: User, slug: str, only: str | None = None) -> dict[str, str]:
    s = find_session(db, user, slug)
    found = source(db, user, s)
    if found is None:
        raise Conflict("Your program has no such workout any more, so the change stays in this session.")
    p, w = found
    data = deepcopy(p.data)
    if s.kind == "endurance":
        new = {"steps": [{"kind": st.get("kind") or "work", "label": (st.get("label") or "")[:60], "minutes": st["minutes"],
                          "zone": st["zone"], "target": (st.get("target") or "")[:120]} for st in s.content["steps"]],
               "minutes": max(5, s.minutes)}
    else:
        new = {"exercises": _merged(db, user, p, w, s, only)}
        if [supersets.mark(x) for x in new["exercises"]] != [supersets.mark(x) for x in w["exercises"]]:
            new["minutes"] = max(5, s.minutes)  # exercises done in turns take less time
    if new.get("exercises") == []:
        raise Conflict("Nothing would be left of this workout.")
    was = planning.planned_on(s)
    n = programs.week_number(p, was)
    # the workouts in force in that week take all of it; a later stage has its own sets and steps and stays
    lists = [data, *sorted((st for st in data.get("stages") or [] if st["from_week"] <= n and st["kind"] == s.kind),
                           key=lambda st: st["from_week"])]
    target = programs.find_workout(lists[-1]["workouts"], was, s.kind, s.title)
    if target is None:
        raise Conflict("Your program has no such workout any more, so the change stays in this session.")
    target.update(new)
    change = _remember(db, user, [], p)
    if not (only and s.content.get("edited")):  # else its other changes can still be taken over
        s.content = {**s.content, "in_program": True}
    _change_program(db, user, p, data)
    return {"message": f"{s.title}: like this every week.", "undo": change}


# ---- training days ---------------------------------------------------------------------------------------------
def training_day(db: Session, user: User, day: str, on: bool, moves: list[Any]) -> dict[str, str]:
    """Switch a weekday on or off. `moves` say for the program's workouts of a day switched off where each goes
    ({"kind", "title", "to": weekday or None to leave it out}); the weeks follow at once."""
    today, prof, p = clock.today(), _profile(db, user), programs.active(db, user)
    name, before = day.lower(), prof.changed_at
    agreed = programs.agreed_weeks(db, user, today)
    stale = before and db.scalar(select(PlanWeek.id).where(
        PlanWeek.user_id == user.id, PlanWeek.week_start >= clock.monday(today), PlanWeek.updated_at < before).limit(1))
    change = _remember(db, user, sorted({clock.monday(today)} | agreed) if moves else [], p if moves else None, days=True)
    data = deepcopy(p.data) if p else None
    for m in moves:
        if data is None or not programs.move_workout(data, _weekday(today, name), m.kind, m.title, m.to.lower() if m.to else None):
            raise Conflict(f"Your program has no {m.title} on {fmt.WEEKDAYS_LONG[fmt.WEEKDAYS.index(day)]} any more.")
        _follow(db, user, _weekday(today, name).weekday(), m, agreed)
    if p and data is not None and moves:
        _change_program(db, user, p, data)
    profile_svc.set_availability(db, user, [(day, on, None)])
    if p and not stale:
        # the weeks fit the days: they are not out of date
        prof.changed_at = before
    db.commit()
    long_day = fmt.WEEKDAYS_LONG[fmt.WEEKDAYS.index(day)]
    return {"message": f"{long_day} is a training day now." if on else f"{long_day} stays free from now on.", "undo": change}


def _weekday(today: dt.date, name: str) -> dt.date:
    return clock.monday(today) + dt.timedelta(days=programs.DAYS.index(name))


def _follow(db: Session, user: User, weekday: int, m: Any, agreed: set[dt.date]) -> None:
    """The planned sessions of that workout that filling the weeks again does not reach: in a week agreed for once, one
    the user moved (it stays there), and this week's when its new day is over (it stays, as that day's one)."""
    today = clock.today()
    for s in db.scalars(select(PlannedSession).where(
            PlannedSession.user_id == user.id, PlannedSession.date >= today, PlannedSession.status == "planned",
            PlannedSession.kind == m.kind)):
        if planning.planned_on(s).weekday() != weekday or s.title.strip().lower() != m.title.strip().lower() \
                or (s.content or {}).get("extra") or planning._started(db, s):
            continue
        if m.to is None:
            db.delete(s)
            continue
        new = clock.monday(s.date) + dt.timedelta(days=programs.DAYS.index(m.to.lower()))
        if "planned_on" in (s.content or {}) or new < today:
            _moved(s, s.date, new)
        elif clock.monday(s.date) in agreed:
            s.date = new
    db.flush()


# ---- days off ----------------------------------------------------------------------------------------------------
def _dates(first: dt.date, last: dt.date) -> list[dt.date]:
    return [first + dt.timedelta(days=i) for i in range((last - first).days + 1)]


def days_off_view(db: Session, user: User) -> list[dict[str, Any]]:
    today = clock.today().isoformat()
    prof = profile_svc.get_profile(db, user)
    return [{"id": e["id"], "from": e["from"], "to": e["to"], "allow": e["allow"],
             "label": _range_text(dt.date.fromisoformat(e["from"]), dt.date.fromisoformat(e["to"]))}
            for e in sorted((prof.days_off or []) if prof else [], key=lambda e: e["from"]) if e["to"] >= today]


def _range_text(first: dt.date, last: dt.date) -> str:
    one = f"{fmt.wd(first)} {fmt.day_month(first)}"
    return one if first == last else f"{one} – {fmt.wd(last)} {fmt.day_month(last)}"


def mark_days_off(db: Session, user: User, first: dt.date, last: dt.date, allow: str, dry: bool) -> dict[str, Any]:
    """Keep these dates free. `dry` only says what would change. Returns {"changes": [{"title", "kind", "sport", "from",
    "to", "note"}], "message", "id"}: `to` is empty for what is left out."""
    today = clock.today()
    if first < today or last < first:
        raise Conflict("Pick days from today on.")
    if (last - first).days >= LONGEST_DAYS_OFF:
        raise Conflict(f"At most {LONGEST_DAYS_OFF} days at once.")
    prof, dates = _profile(db, user), _dates(first, last)
    if set(dates) & set(profile_svc.days_off(db, user)):
        raise Conflict("Some of these days are marked already. Take the old entry out first.")
    p = programs.active(db, user)
    mondays = sorted({clock.monday(d) for d in dates})
    snaps = _snapshots(db, user, mondays)
    changes: list[dict[str, Any]] = []
    for monday in mondays:
        changes += _clear(db, user, monday, set(dates), allow)
    own = _skip_own(db, user, dates, changes) if allow == "nothing" else {}
    changes.sort(key=lambda c: c.pop("day"))
    if dry:
        db.rollback()
        return {"changes": changes, "message": "", "id": ""}
    entry = {"id": secrets.token_hex(4), "from": first.isoformat(), "to": last.isoformat(), "allow": allow, "own": own,
             "weeks": snaps, "program": _fingerprint(p)}
    prof.days_off = [*(e for e in prof.days_off or [] if e["to"] >= today.isoformat()), entry]
    db.commit()
    n = len(dates)
    text = _range_text(first, last)
    return {"changes": changes, "id": entry["id"],
            "message": f"{text} {'stay' if n > 1 else 'stays'} free." if allow == "nothing" else f"{text}: only stretching."}


def _fingerprint(p: Program | None) -> list[Any] | None:
    return [p.id, p.updated_at.isoformat()] if p else None


def _clear(db: Session, user: User, monday: dt.date, off: set[dt.date], allow: str) -> list[dict[str, Any]]:
    lost = [s for s in db.scalars(select(PlannedSession).where(
        PlannedSession.user_id == user.id, PlannedSession.date.in_(off), PlannedSession.date >= monday,
        PlannedSession.date < monday + dt.timedelta(days=7), PlannedSession.status == "planned")
        .order_by(PlannedSession.date, PlannedSession.id))
        if not planning._started(db, s) and not training.is_done(db, s)
        and not (allow == "stretch" and s.kind == "mobility" and s.minutes <= planning.STRETCH_ON_OFF_DAY_MINUTES)]
    if not lost:
        return []
    was = {s.id: s.date for s in lost}
    out = []
    for r in short_week.fit(db, user, lost, planning.window(monday, clock.today()), off):
        s = r["session"]
        note = (f"in place of {r['instead'].title}" if r["instead"] else
                f"the most important is in {r['into'][0].title}" if r["into"] else "" if r["to"] else "left out")
        out.append({"day": was[s.id], "title": s.title, "kind": s.kind, "sport": s.sport or "",
                    "from": f"{fmt.wd(was[s.id])} {was[s.id].day}", "to": f"{fmt.wd(r['to'])} {r['to'].day}" if r["to"] else "",
                    "note": note})
        if not r["to"]:
            db.delete(s)
    db.flush()
    return out


def _skip_own(db: Session, user: User, dates: list[dt.date], changes: list[dict[str, Any]]) -> dict[str, list[str]]:
    """The user's weekly classes do not take place on these dates; one they put on a single date stays."""
    out: dict[str, list[str]] = {}
    for a in profile_svc.own_activities(db, user):
        sch = a.schedule or {}
        days = [d for d in dates if sch.get("type") == "weekly" and fmt.wd(d) in sch.get("days", [])
                and d.isoformat() not in sch.get("skip", [])]
        if not days:
            continue
        a.schedule = {**sch, "skip": sorted({*sch.get("skip", []), *(d.isoformat() for d in days)})}
        out[str(a.id)] = [d.isoformat() for d in days]
        changes += [{"day": d, "title": a.title, "kind": "other", "sport": "", "from": f"{fmt.wd(d)} {d.day}", "to": "",
                     "note": "left out"} for d in days]
    return out


def drop_days_off(db: Session, user: User, entry_id: str) -> None:
    """These days take training again: the weeks are as before, or filled from a program that changed since."""
    prof = _profile(db, user)
    entry = next((e for e in prof.days_off or [] if e["id"] == entry_id), None)
    if entry is None:
        raise NotFound(entry_id)
    prof.days_off = [e for e in prof.days_off if e is not entry]
    for a in db.scalars(select(OwnActivity).where(OwnActivity.user_id == user.id,
                                                  OwnActivity.id.in_([int(i) for i in entry["own"]]))):
        a.schedule = {**a.schedule, "skip": [d for d in a.schedule.get("skip", []) if d not in entry["own"][str(a.id)]]}
    db.flush()
    p, today = programs.active(db, user), clock.today()
    if p is None or entry["program"] == _fingerprint(p):
        for snap in entry["weeks"]:
            planning.restore(db, user, snap)
        db.commit()
        programs.refresh_weights(db, user)
        return
    db.commit()
    for monday in sorted({clock.monday(d) for d in _dates(dt.date.fromisoformat(entry["from"]), dt.date.fromisoformat(entry["to"]))}):
        if monday >= max(p.starts_on, clock.monday(today)):
            programs.fill_week(db, user, p, monday, today, keep_edited=True)


# ---- training on top of the plan -----------------------------------------------------------------------------------
KEPT_KEYS = ("exercises", "steps", "notes")


def copy_of(db: Session, user: User, like: PlannedSession, day: dt.date) -> PlannedSession:
    """The same workout once more on top of the plan. No commit."""
    content = {k: deepcopy(like.content[k]) for k in KEPT_KEYS if k in (like.content or {})}
    s = PlannedSession(user_id=user.id, slug=_free_slug(db, user, day, like.kind), status="planned", date=day,
                       content={**content, "extra": True}, week_id=None, kind=like.kind, sport=like.sport, title=like.title,
                       minutes=like.minutes, gym_id=like.gym_id, summary="")
    db.add(s)
    training._put_on(db, s, day)
    db.flush()
    return s


def train_now(db: Session, user: User, copy: str | None, title: str, exercises: list[Any]) -> dict[str, Any]:
    """A session today that the plan does not have: a copy of a planned one, or a gym session from these exercises (the
    app starts it empty and sends the first one; until then nothing of it is here).
    Returns {"id", "detail"}: which screen opens it."""
    today = clock.today()
    if copy:
        s = copy_of(db, user, find_session(db, user, copy), today)
    else:
        gym, _ = planning._missing_equipment(db, user)
        # its length follows its exercises (training.edit_session), and Stop takes it away (training.stop)
        s = PlannedSession(user_id=user.id, slug=_free_slug(db, user, today, "strength"), status="planned", date=today,
                           content={"exercises": [], "grows": True, "extra": True}, week_id=None, kind="strength", sport="",
                           title=title.strip() or "Gym session", minutes=10, gym_id=gym.id if gym else None, summary="")
        db.add(s)
        training._put_on(db, s, today)
        db.flush()
        training.edit_session(db, user, s.slug, exercises)
    db.commit()
    return {"id": s.slug, "detail": _detail(s, False)}


def _free_slug(db: Session, user: User, day: dt.date, kind: str) -> str:
    base, n = f"{day:%y%m%d}-{planning.SHORT.get(kind, kind)}", 1
    taken = set(db.scalars(select(PlannedSession.slug).where(PlannedSession.user_id == user.id)))
    while f"{base}-{n}" in taken:
        n += 1
    return f"{base}-{n}"

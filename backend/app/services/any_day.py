"""Training without fixed weekdays (owner, 2026-12-30: "roughly plan a week and then work through it at one's own pace").

Settings › Coach › Training days: `users.training_days` is "fixed" (default) or "any". Only what is shown and a few rules
about days change; the program and the sessions keep their weekdays, which say in which order things come. With "any":

- `roll`: what was not done on its day is still open, so it stands on today until the week is over (`rolled_from` in its
  content is the day it stood on before; `planned_on` stays the program's day). Everything that counts from today on
  (planning again, the coach's changes, new weights, "missed") therefore needs no rule of its own.
- `amounts` / `set_amounts`: the rough plan, how often each workout of the program comes in one week. The program stays.
"""
from __future__ import annotations

import datetime as dt
import secrets
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import PlannedSession, PlanWeek, User
from app.services import clock

ANY = "any"
MOST = 7  # times a week


def on(user: User) -> bool:
    return user.training_days == ANY


# ---- what is still open stands on today -----------------------------------------------------------------------
def roll(db: Session, user: User) -> None:
    """Called before a week is read. Last week's stay where they are: a new week starts with its own workouts."""
    if not on(user):
        return
    today = clock.today()
    late = list(db.scalars(select(PlannedSession).where(
        PlannedSession.user_id == user.id, PlannedSession.status == "planned", PlannedSession.kind != "other",
        PlannedSession.date >= clock.monday(today), PlannedSession.date < today)))
    for s in late:
        s.content = rolled(s.content or {}, s.date)
        s.date = today
    if late:
        db.commit()


def rolled(content: dict[str, Any], day: dt.date) -> dict[str, Any]:
    return {"planned_on": day.isoformat(), "rolled_from": day.isoformat(), **content}


def set_mode(db: Session, user: User, mode: str) -> None:
    """Back to fixed days: what was carried along stands on its own day again."""
    user.training_days = mode
    if mode == ANY:
        return
    for s in _rolled(db, user):
        day = dt.date.fromisoformat(s.content["rolled_from"])
        s.date = day
        s.content = {k: v for k, v in s.content.items() if k != "rolled_from" and not (k == "planned_on" and v == day.isoformat())}


def drop_rolled(db: Session, user: User) -> None:
    """A new program takes the place of what the one before had left open."""
    from app.services import planning  # late: it imports this module's neighbours

    for s in _rolled(db, user):
        if not planning._started(db, s) and not s.content.get("extra"):
            db.delete(s)


def _rolled(db: Session, user: User) -> list[PlannedSession]:
    return list(db.scalars(select(PlannedSession).where(
        PlannedSession.user_id == user.id, PlannedSession.status == "planned", PlannedSession.date >= clock.monday(clock.today()),
        PlannedSession.content["rolled_from"].astext.is_not(None))))


def in_order(s: PlannedSession) -> tuple[Any, ...]:
    """The order of the open workouts: as the program has them, what was left first."""
    return ((s.content or {}).get("rolled_from") or s.date.isoformat(), s.id)


def is_free(user: User, s: PlannedSession) -> bool:
    """Still to do and on no day. The user's own activities keep theirs."""
    return on(user) and s.status == "planned" and s.kind != "other"


# ---- the rough plan of a week ---------------------------------------------------------------------------------
def _key(kind: str, title: str) -> tuple[str, str]:
    return kind, title.strip().lower()


def _of_week(db: Session, user: User, monday: dt.date) -> tuple[dict[tuple[str, str], list[PlannedSession]], list[dict[str, Any]]]:
    """This week's workouts by name, without what was logged on top, and those taken out of it."""
    from app.services import plan

    groups: dict[tuple[str, str], list[PlannedSession]] = {}
    for s in plan.week_sessions(db, user, monday):
        if s.status != "skipped" and not (s.content or {}).get("logged") and s.kind != "other":
            groups.setdefault(_key(s.kind, s.title), []).append(s)
    week = db.scalar(select(PlanWeek).where(PlanWeek.user_id == user.id, PlanWeek.week_start == monday))
    return groups, list(week.deleted or []) if week else []


def amounts(db: Session, user: User, monday: dt.date) -> list[dict[str, Any]]:
    """Every workout of the week with how often it comes (`n`, 0 = taken out) and how often it is done already."""
    groups, gone = _of_week(db, user, monday)
    out = [(min(in_order(s) for s in rows), {
        "kind": rows[0].kind, "title": rows[0].title, "sport": rows[0].sport or "", "minutes": rows[0].minutes,
        "n": len(rows), "done": sum(s.status == "done" for s in rows)}) for rows in groups.values()]
    names = set(groups)
    for e in gone:
        x = e["session"]
        if (name := _key(x["kind"], x["title"])) not in names and x["kind"] != "other":
            names.add(name)
            day = (x["content"] or {}).get("rolled_from") or x["date"]
            out.append(((day, 0), {"kind": x["kind"], "title": x["title"], "sport": x["sport"] or "",
                                   "minutes": x["minutes"], "n": 0, "done": 0}))
    return [x for _, x in sorted(out, key=lambda pair: pair[0])]


def set_amounts(db: Session, user: User, monday: dt.date, wanted: list[Any]) -> dict[str, str]:
    """The user's rough plan for one week. Fewer: the ones added last go first, then the latest of the week (as if
    deleted by hand, so no refill brings them back). More: what was taken out comes back, then copies on top."""
    from app.services import by_hand, delete_planned, planning, training

    roll(db, user)
    days = planning.window(monday, clock.today())
    if not days or monday != clock.monday(monday):
        raise training.Conflict("That week is over.")
    groups, gone = _of_week(db, user, monday)
    added: list[str] = []
    out: list[str] = []
    back: list[str] = []
    for a in wanted:
        name = _key(a.kind, a.title)
        rows, taken = groups.get(name, []), [e for e in gone if _key(e["session"]["kind"], e["session"]["title"]) == name]
        if not rows and not taken:
            raise training.Conflict(f"“{a.title}” is not in this week any more. Open the window again.")
        less, more = max(0, len(rows) - a.n), max(0, a.n - len(rows))
        if less:
            free = sorted((s for s in rows if not training.is_done(db, s) and not planning._started(db, s)),
                          key=lambda s: (bool(s.content.get("extra")), in_order(s)), reverse=True)
            if len(free) < less:
                raise training.Conflict(f"“{a.title}” is done or running already, so it stays.")
            for s in free[:less]:
                out.append(s.slug)
                delete_planned.take_out(db, user, s)
        for e in taken[:more]:
            back.append(e["slug"])
            rows = [*rows, delete_planned.put_in(db, user, e["slug"])]
        for _ in range(more - len(taken)):
            s = by_hand.copy_of(db, user, rows[0], _free_day(db, user, days, rows[0]))
            added.append(s.slug)
    if not (added or out or back):
        db.commit()
        return {"message": "Your week stays as it is.", "undo": ""}
    prof = by_hand._profile(db, user)
    prof.last_change = {"id": secrets.token_hex(6), "weeks": [], "program": None, "days": None,
                        "amounts": {"added": added, "out": out, "back": back}}
    db.commit()
    return {"message": "Your week is set. The program stays as it is.", "undo": prof.last_change["id"]}


def undo_amounts(db: Session, user: User, was: dict[str, list[str]]) -> None:
    """What was started or done since stays."""
    from app.services import delete_planned, planning, training

    for slug in [*was["added"], *was["back"]]:
        s = db.scalar(select(PlannedSession).where(PlannedSession.user_id == user.id, PlannedSession.slug == slug))
        if s is None or training.is_done(db, s) or planning._started(db, s):
            continue
        if slug in was["added"]:
            db.delete(s)
        else:
            delete_planned.take_out(db, user, s)
    for slug in was["out"]:
        delete_planned.put_in(db, user, slug)


def _free_day(db: Session, user: User, days: list[dt.date], like: PlannedSession) -> dt.date:
    """Where a second one stands inside: the emptiest day left, not beside its twin where that is possible."""
    db.flush()
    there = list(db.scalars(select(PlannedSession).where(PlannedSession.user_id == user.id, PlannedSession.date.in_(days))))

    def load(day: dt.date) -> tuple[Any, ...]:
        here = [s for s in there if s.date == day]
        return any(_key(s.kind, s.title) == _key(like.kind, like.title) for s in here), len(here), -abs((day - like.date).days)
    return min(days, key=load)

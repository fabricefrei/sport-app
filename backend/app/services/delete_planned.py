"""Taking one workout out of the plan by hand (owner, 2026-12-25).

"Only this" deletes the one workout or the one date of an own activity; everything else stays. With `rework` the rest of
that week is adapted too, without an AI call: the workout moves to a free day, else its essentials go into the other
sessions (short_week.place). With the coach on, the app hands that part to the coach instead (js/components/delete-planned.js).

A week remembers what was deleted (`plan_weeks.deleted`), so filling it from the program again does not bring it back
and Undo can. A reworked week counts as changed for once (programs.agreed_weeks). A new program starts without them.
"""
from __future__ import annotations

import datetime as dt
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.models import Activity, OwnActivity, PlannedSession, PlanWeek, User
from app.services import clock, fmt
from app.services.plan import NotFound, find_session, week_sessions

OWN = "own-"  # the id of an own activity in /plan/week


def delete(db: Session, user: User, item: str, day: dt.date | None, rework: bool) -> dict[str, str]:
    """Take it out of the plan. Returns {"message"}: what happened, in one or two sentences."""
    if item.startswith(OWN):
        a = _own(db, user, item, day)
        a.schedule = {**a.schedule, "skip": sorted({*a.schedule.get("skip", []), day.isoformat()})}  # type: ignore[union-attr]
        db.commit()
        return {"message": f"{a.title} deleted."}
    return _delete_session(db, user, item, rework)


def restore(db: Session, user: User, item: str, day: dt.date | None) -> None:
    """Undo of `delete`."""
    if item.startswith(OWN):
        a = _own(db, user, item, day)
        a.schedule = {**a.schedule, "skip": [d for d in a.schedule.get("skip", []) if d != day.isoformat()]}  # type: ignore[union-attr]
        db.commit()
        return
    _restore_session(db, user, item)


# ---- an own activity on one date --------------------------------------------------------------------------
def _own(db: Session, user: User, item: str, day: dt.date | None) -> OwnActivity:
    number = item.removeprefix(OWN)
    a = db.scalar(select(OwnActivity).where(OwnActivity.user_id == user.id, OwnActivity.id == int(number))
                  ) if number.isdecimal() else None
    if a is None or day is None or not _is_on(a.schedule or {}, day):
        raise NotFound(item)
    return a


def _is_on(schedule: dict[str, Any], day: dt.date) -> bool:
    if schedule.get("type") == "once":
        return schedule.get("date") == day.isoformat()
    return fmt.wd(day) in schedule.get("days", [])


# ---- a planned session ------------------------------------------------------------------------------------
def _week(db: Session, user: User, day: dt.date) -> PlanWeek:
    monday = clock.monday(day)
    week = db.scalar(select(PlanWeek).where(PlanWeek.user_id == user.id, PlanWeek.week_start == monday))
    if week is None:
        week = PlanWeek(user_id=user.id, week_start=monday, label=fmt.week_range(monday), deleted=[])
        db.add(week)
        db.flush()
    return week


def _remember(week: PlanWeek, entries: list[dict[str, Any]]) -> None:
    week.deleted = entries
    flag_modified(week, "updated_at")  # stays: whether the week is out of date is about the goal and the days


def _delete_session(db: Session, user: User, slug: str, rework: bool) -> dict[str, str]:
    from app.services import planning, training  # late: they import this module's neighbours

    s = find_session(db, user, slug)
    if s.status != "planned" or db.scalar(select(Activity.id).where(
            Activity.user_id == user.id, Activity.matched_session_id == s.id).limit(1)):
        raise training.Conflict("This workout is done. Delete it from its own page or under Activities.")
    if planning._started(db, s):
        raise training.Conflict("This session has started. Stop it first, then delete it.")
    week, title = _week(db, user, s.date), s.title
    entry: dict[str, Any] = {"slug": s.slug, "session": {k: getattr(s, k) for k in planning.UNDO_FIELDS}
                             | {"date": s.date.isoformat()}}
    days = planning.window(week.week_start, clock.today())
    said = ""
    if rework and days:
        entry["undo"] = planning.snapshot(db, user, week.week_start, days)
        said = _rework(db, user, s, days)
    if s.date.isoformat() == entry["session"]["date"]:  # not moved to another day
        db.delete(s)
    _remember(week, [e for e in week.deleted if e["slug"] != slug] + [entry])
    db.commit()
    return {"message": f"{title}: {said}" if said else
            f"{title} deleted." + (" The rest of the week fits as it is." if rework else "")}


def _row(s: PlannedSession) -> dict[str, Any]:
    return {"id": s.id, "date": s.date, "kind": s.kind, "sport": s.sport or "", "title": s.title, "minutes": s.minutes,
            "summary": s.summary, "content": s.content or {}}


def _rework(db: Session, user: User, lost: PlannedSession, days: list[dt.date]) -> str:
    """Fit the lost workout into the rest of its week. Sessions done or running count, but stay as they are, and so
    does their day. Returns what changed in words, "" when nothing had to."""
    from app.services import planning, programs, short_week
    from app.services import profile as profile_svc

    rows, open_, taken = [], {}, {lost.date}
    for s in week_sessions(db, user, clock.monday(lost.date)):
        if s.id == lost.id or s.status in ("skipped", "moved"):
            continue
        if s.status == "planned" and not planning._started(db, s):
            if s.date < days[0]:
                continue  # missed: trains nothing
            open_[s.id] = s
        elif s.kind != "mobility":
            taken.add(s.date)
        rows.append(_row(s))
    p, prof = programs.active(db, user), profile_svc.get_profile(db, user)
    after = short_week.place(db, user, rows, [_row(lost)], [d for d in days if d not in taken], set(),
                             (prof.availability if prof else {}) or {},
                             max(1, (p.data.get("rest_days_per_week") or 0) if p else 0), one_hard=False)

    said = []
    by_id = {r["id"]: r for r in after}
    if (new := by_id.get(lost.id)) is not None:
        gone = [s for i, s in open_.items() if i not in by_id]
        said.append(f"now on {fmt.wd_long(new['date'])}" + (f", in place of {gone[0].title}" if gone else ""))
        for s in gone:
            db.delete(s)
        lost.date, lost.summary = new["date"], new["summary"]
    for i, s in open_.items():
        r = by_id.get(i)
        if r is None or r["content"] == (s.content or {}):
            continue
        s.minutes, s.summary, s.content = r["minutes"], r["summary"], r["content"]
        said.append(f"its most important exercises are in {s.title} on {fmt.wd_long(s.date)} now")
    return ", ".join(said) + "." if said else ""


def _restore_session(db: Session, user: User, slug: str) -> None:
    from app.services import planning

    for week in db.scalars(select(PlanWeek).where(PlanWeek.user_id == user.id, PlanWeek.deleted != [])
                           .order_by(PlanWeek.week_start.desc())):
        entry = next((e for e in week.deleted if e["slug"] == slug), None)
        if entry is not None:
            break
    else:
        raise NotFound(slug)
    row = entry["session"] | {"date": dt.date.fromisoformat(entry["session"]["date"])}
    if entry.get("undo"):
        planning.restore(db, user, entry["undo"])
    if not entry.get("undo") or row["date"] < clock.today():  # a snapshot holds only the days from today on
        planning.put_back(db, user, week, [row])
    _remember(week, [e for e in week.deleted if e is not entry])
    db.commit()


# ---- for the program (programs.py, planning.save_plan) --------------------------------------------------------
def without_deleted(rows: list[dict[str, Any]], week: PlanWeek | None) -> list[dict[str, Any]]:
    """The program's rows for a week without the workouts the user deleted from it: same day, kind and title."""
    out = list(rows)
    for e in (week.deleted or []) if week else []:
        x = e["session"]
        hit = next((r for r in out if (r["date"].isoformat(), r["kind"], r["title"].strip().lower())
                    == (x["date"], x["kind"], x["title"].strip().lower())), None)
        if hit is not None:
            out.remove(hit)
    return out


def reworked_weeks(db: Session, user: User, today: dt.date) -> set[dt.date]:
    return {w.week_start for w in _weeks_from(db, user, today) if any(e.get("undo") for e in w.deleted)}


def forget(db: Session, user: User, today: dt.date) -> None:
    """A new program takes the place of what was changed before."""
    for w in _weeks_from(db, user, today):
        _remember(w, [])


def _weeks_from(db: Session, user: User, today: dt.date) -> list[PlanWeek]:
    return list(db.scalars(select(PlanWeek).where(PlanWeek.user_id == user.id, PlanWeek.deleted != [],
                                                  PlanWeek.week_start >= clock.monday(today))))

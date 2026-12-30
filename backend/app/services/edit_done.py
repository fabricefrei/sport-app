"""Correcting something that was done (owner, 2026-12-26): the day, how long, how far, how hard, which sport. Everything
counted from it (week, Progress, the coach, the calories for Health Connect) reads the corrected values.

What can be changed depends on where it comes from (`can` in `view`):
- logged by hand on top of the plan (activities.log): everything; its session in the week changes with it
- a workout of the plan ticked off by hand: all but its name, which is the plan's
- a gym or stretching session done in the app: the day and the length; exercises and sets of a gym session are corrected in
  the session itself (training.edit_session, log_set, swap)
- a recording of a watch: name, sport, length, distance, how hard. Its start stays: that is how the imports know that they
  have it already. What was recorded is kept (`as_recorded`) and the user's values on top of it (`by_user`), so nothing is
  lost, and a better recording of the same workout takes them over (`carry_over`).
"""
from __future__ import annotations

import datetime as dt
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.integrations.workout_metrics import cut
from app.models import Activity, PlannedSession, SessionResult, User
from app.services import clock, garmin_sync, sports, training
from app.services.activities import LOG_DAYS
from app.services.plan import NotFound

OURS = ("coach", "coach_tried", "curve_checked", "stands_for", "share", "as_recorded", "by_user")  # written by the app, not by the watch


def _find(db: Session, user: User, activity_id: int) -> tuple[Activity, PlannedSession | None]:
    a = db.scalar(select(Activity).where(Activity.user_id == user.id, Activity.id == activity_id))
    if a is None:
        raise NotFound(str(activity_id))
    return a, db.get(PlannedSession, a.matched_session_id) if a.matched_session_id else None


def _can(db: Session, a: Activity, s: PlannedSession | None) -> list[str]:
    if a.source != "manual":
        return ["title", "sport", "minutes", "distanceKm", "intensity"]
    if s is not None and (s.content or {}).get("logged"):
        return ["title", "sport", "date", "minutes", "distanceKm", "intensity"]
    if a.kind == "strength" or db.scalar(select(SessionResult.id).where(SessionResult.session_id == a.matched_session_id)):
        return ["date", "minutes"]
    return ["date", "minutes"] if a.kind == "mobility" else ["sport", "date", "minutes", "distanceKm", "avgHr", "intensity"]


def view(db: Session, user: User, activity_id: int) -> dict[str, Any]:
    a, s = _find(db, user, activity_id)
    known = sports.of(a, s.sport if s is not None else "")
    return {"id": a.id, "title": a.title, "kind": a.kind, "sport": known["key"] if known else "", "sportName": known["name"] if known else "",
            "date": clock.local(a.start).date().isoformat(), "minutes": a.minutes, "distanceKm": a.distance_km,
            "avgHr": a.metrics.get("avg_hr"), "intensity": a.metrics.get("intensity"), "recorded": a.source != "manual",
            "can": _can(db, a, s)}


def save(db: Session, user: User, activity_id: int, changes: dict[str, Any]) -> dict[str, Any]:
    """`changes`: only the fields to change. Undo is the same call with the values of before."""
    a, s = _find(db, user, activity_id)
    can = _can(db, a, s)
    if wrong := [k for k in changes if k not in can]:
        raise training.Conflict(f"This cannot be changed here: {', '.join(wrong)}.")
    for k in ("title", "date", "minutes"):
        if k in changes and not changes[k]:
            raise training.Conflict(f"The {k} is missing.")
    if "title" in changes:
        changes["title"] = changes["title"].strip()
    today, day = clock.today(), clock.local(a.start).date()
    if changes.get("date", day) != day and not today - dt.timedelta(days=LOG_DAYS) <= changes["date"] <= today:
        raise training.Conflict(f"Pick a day of the last {LOG_DAYS} days.")
    if changes.get("sport"):  # "" says again that nobody knows it
        what = sports.chosen(user, changes["sport"], "")
        if what is None or a.source == "manual" and not _is_own(s) and what["kind"] == "strength":
            raise training.Conflict("Pick a sport from the list.")
    if a.source != "manual":
        _recording(db, user, a, s, changes)
    else:
        _by_hand(db, user, a, s, changes)
    db.commit()
    return view(db, user, activity_id)


def _is_own(s: PlannedSession | None) -> bool:
    return s is not None and bool((s.content or {}).get("logged"))


def _sport(user: User, key: str | None) -> dict[str, Any]:
    """The fields of metrics that say which sport it was."""
    what = sports.chosen(user, key, "")
    return {"sport": key or "", "own_sport": what if (key or "").startswith(sports.OWN) else None}


def _by_hand(db: Session, user: User, a: Activity, s: PlannedSession | None, changes: dict[str, Any]) -> None:
    metrics = dict(a.metrics)
    if "sport" in changes:
        metrics |= _sport(user, changes["sport"])
        a.kind = (sports.chosen(user, changes["sport"], "") or {"kind": "other" if _is_own(s) or s is None else s.kind})["kind"]
    if "title" in changes:
        a.title = changes["title"]
    if "distanceKm" in changes:
        a.distance_km = changes["distanceKm"]
    for k, name in (("avgHr", "avg_hr"), ("intensity", "intensity")):
        if k in changes:
            metrics[name] = changes[k]
    day, minutes = changes.get("date", clock.local(a.start).date()), changes.get("minutes", a.minutes)
    if "date" in changes or "minutes" in changes:
        seconds = minutes * 60 if "minutes" in changes else metrics.get("duration_s", a.minutes * 60)
        at = clock.local(a.start)
        start = max(clock.at(day, 0), min(clock.at(day, at.hour, at.minute) + dt.timedelta(seconds=at.second),
                                          clock.now() - dt.timedelta(seconds=seconds)))
        a.start, a.minutes, metrics["duration_s"] = start, minutes, seconds
    a.metrics = {k: v for k, v in metrics.items() if v is not None}
    if s is None:
        return
    if day != s.date:
        training.done_on_another_day(db, s, day)
    if _is_own(s):
        _own_session(a, s)
    db.flush()
    training.move_result(db, user, s, a.start, a.metrics.get("duration_s", a.minutes * 60))


def _own_session(a: Activity, s: PlannedSession) -> None:
    """The session a workout logged by hand has in its week says the same as its activity."""
    s.title, s.kind, s.minutes = a.title[:128], a.kind, a.minutes
    known = sports.of(a)
    s.sport = known["key"] if known else ""
    s.content = {k: v for k, v in s.content.items() if k != "intensity"} | (
        {"intensity": a.metrics["intensity"]} if a.metrics.get("intensity") else {})


def _recording(db: Session, user: User, a: Activity, s: PlannedSession | None, changes: dict[str, Any]) -> None:
    said, was = a.metrics, (a.kind, sports.of(a))
    recorded = said.get("as_recorded") or {"title": a.title, "kind": a.kind, "minutes": a.minutes, "distance_km": a.distance_km,
                                           "metrics": {k: v for k, v in said.items() if k not in OURS}}
    mine = {**said.get("by_user", {}), **changes}
    first = {"title": recorded["title"], "minutes": recorded["minutes"], "distanceKm": recorded["distance_km"], "intensity": None,
             "sport": (sports.of(Activity(title=recorded["title"], metrics=recorded["metrics"])) or {}).get("key", "")}
    mine = {k: v for k, v in mine.items() if v != first[k]}

    metrics = dict(recorded["metrics"])
    a.title, a.kind, a.minutes = mine.get("title", recorded["title"]), recorded["kind"], mine.get("minutes", recorded["minutes"])
    a.distance_km = recorded["distance_km"]
    if "minutes" in mine:
        metrics, a.distance_km = cut(metrics, a.minutes * 60, a.distance_km, garmin_sync._latest_metric(db, user, "ftp"))
    if "distanceKm" in mine:
        a.distance_km = mine["distanceKm"]
    if "sport" in mine:
        metrics |= _sport(user, mine["sport"])
        a.kind = (sports.chosen(user, mine["sport"], "") or {"kind": a.kind})["kind"]
    if "intensity" in mine:
        metrics["intensity"] = mine["intensity"]
    metrics |= {k: v for k, v in said.items() if k in OURS[:5]} | ({"as_recorded": recorded, "by_user": mine} if mine else {})
    a.metrics = {k: v for k, v in metrics.items() if v is not None}
    db.flush()
    if _is_own(s):
        _own_session(a, s)  # type: ignore[arg-type]
    elif (a.kind, sports.of(a)) != was:
        _match_again(db, user, a, s)


def _match_again(db: Session, user: User, a: Activity, s: PlannedSession | None) -> None:
    """Another sport may stand for another workout of that day, or for none."""
    a.matched_session_id = None
    db.flush()
    if s is not None:
        training.open_unless_done(db, s)
        db.flush()
    said = str(a.metrics.get("sport") or "")
    metrics = dict(a.metrics)
    found = garmin_sync.claim_session(db, user, a.kind, a.start, garmin_sync.sport_for(said), said, metrics, a.minutes)
    a.metrics = metrics
    a.matched_session_id = found.id if found is not None else None
    if _is_own(found):
        _own_session(a, found)  # type: ignore[arg-type]


def carry_over(db: Session, user: User, a: Activity) -> None:
    """A recording that took the place of another one of the same workout (garmin_sync.replace_health_copy): what the user
    had corrected on that one holds for it too."""
    mine = a.metrics.get("by_user")
    if not mine:
        return
    a.metrics = {k: v for k, v in a.metrics.items() if k != "by_user"}
    _recording(db, user, a, db.get(PlannedSession, a.matched_session_id) if a.matched_session_id else None, mine)

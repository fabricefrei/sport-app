"""Logging a gym session: sets, swaps, finish, stop. Everything is scoped to the current user."""
import datetime as dt
import re
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.models import Exercise, GymMissingEquipment, PlannedSession, SessionResult, SetLog, User
from app.services import clock, fmt
from app.services.plan import NotFound, find_session, result_view


class Conflict(Exception):
    pass


def planned_exercise(s: PlannedSession, slug: str) -> dict[str, Any]:
    for x in s.content.get("exercises", []):
        if x["id"] == slug:
            return x
    raise NotFound(slug)


def _library_match(db: Session, name: str) -> Exercise | None:
    """'Hack squat (machine)' finds the library's 'Hack squat'; anything else stays a free name."""
    plain = re.sub(r"\s*\(.*?\)\s*", " ", name).strip().lower()
    return db.scalar(select(Exercise).where(Exercise.name.ilike(plain)))


def _swap_for(s: PlannedSession, planned: str) -> dict[str, Any] | None:
    return s.content.get("swaps", {}).get(planned)


def _logs(db: Session, user: User, s: PlannedSession) -> list[SetLog]:
    return list(db.scalars(select(SetLog).where(SetLog.user_id == user.id, SetLog.session_id == s.id)
                           .order_by(SetLog.done_at, SetLog.id)))


def log_view(db: Session, user: User, slug: str) -> dict[str, Any]:
    """What is logged so far, so a reloaded session screen can show it again."""
    s = find_session(db, user, slug)
    return {
        "sets": [{"exercise": log.planned_exercise_slug, "set": log.set_number, "weight": log.weight,
                  "reps": log.reps} for log in _logs(db, user, s)],
        "swaps": {k: v["name"] for k, v in s.content.get("swaps", {}).items()},
    }


def log_set(db: Session, user: User, slug: str, exercise: str, set_number: int, weight: float, reps: int) -> dict[str, Any]:
    """One row per (planned exercise, set number): logging it again corrects it."""
    s = find_session(db, user, slug)
    planned_exercise(s, exercise)
    swap = _swap_for(s, exercise)
    log = db.scalar(select(SetLog).where(SetLog.user_id == user.id, SetLog.session_id == s.id,
                                         SetLog.planned_exercise_slug == exercise, SetLog.set_number == set_number))
    if log is None:
        log = SetLog(user_id=user.id, session_id=s.id, planned_exercise_slug=exercise, set_number=set_number)
        db.add(log)
    log.exercise_slug = swap["slug"] if swap else exercise
    log.exercise_name = swap["name"] if swap else None
    log.weight, log.reps, log.done_at = weight, reps, clock.now()
    db.commit()
    return log_view(db, user, slug)


def delete_set(db: Session, user: User, slug: str, exercise: str, set_number: int) -> dict[str, Any]:
    s = find_session(db, user, slug)
    db.execute(delete(SetLog).where(SetLog.user_id == user.id, SetLog.session_id == s.id,
                                    SetLog.planned_exercise_slug == exercise, SetLog.set_number == set_number))
    db.commit()
    return log_view(db, user, slug)


def swap(db: Session, user: User, slug: str, exercise: str, name: str, missing: bool) -> dict[str, Any]:
    """Later sets of this exercise are logged as `name`. With `missing`, the gym loses that equipment."""
    s = find_session(db, user, slug)
    x = planned_exercise(s, exercise)
    match = _library_match(db, name)
    swaps = dict(s.content.get("swaps", {}))
    swaps[exercise] = {"name": name, "slug": match.slug if match else None}
    s.content = {**s.content, "swaps": swaps}
    item = x.get("equipment")
    if missing and item and s.gym_id is not None:
        have = db.scalar(select(GymMissingEquipment).where(
            GymMissingEquipment.user_id == user.id, GymMissingEquipment.gym_id == s.gym_id,
            GymMissingEquipment.item == item))
        if have is None:
            db.add(GymMissingEquipment(user_id=user.id, gym_id=s.gym_id, item=item))
    db.commit()
    return log_view(db, user, slug)


def _name_of(db: Session, log: SetLog, names: dict[str, str]) -> str:
    return log.exercise_name or names.get(log.exercise_slug or log.planned_exercise_slug or "", "Exercise")


def _highlights(db: Session, user: User, s: PlannedSession, logs: list[SetLog]) -> list[dict[str, Any]]:
    names = {e.slug: e.name for e in db.scalars(select(Exercise))}
    groups: dict[str, list[SetLog]] = {}
    for log in logs:
        groups.setdefault(log.planned_exercise_slug or log.exercise_slug or "", []).append(log)
    out = []
    for group in groups.values():
        group.sort(key=lambda g: g.set_number)
        name = _name_of(db, group[0], names)
        weights = {g.weight or 0 for g in group}
        reps = ", ".join(str(g.reps or 0) for g in group)
        if len(weights) == 1:
            title = f"{name} {fmt.number(group[0].weight or 0)} kg × {reps}"
        else:
            title = f"{name} " + ", ".join(f"{fmt.number(g.weight or 0)} × {g.reps or 0}" for g in group)
        best = max(weights)
        first = group[0]
        same = SetLog.exercise_name == first.exercise_name if first.exercise_name else SetLog.exercise_slug == first.exercise_slug
        before = list(db.scalars(select(SetLog).where(
            SetLog.user_id == user.id, SetLog.session_id != s.id, same).order_by(SetLog.done_at.desc())))
        up, detail = False, "First time logged"
        if before:
            last = max(b.weight or 0 for b in before if b.session_id == before[0].session_id)
            diff = best - last
            if diff > 0:
                up, detail = True, f"{fmt.signed(round(diff, 2))} kg since last time"
            elif diff == 0:
                detail = "Same weight as last time"
            else:
                detail = f"{fmt.number(round(-diff, 2))} kg lighter than last time"
        out.append({"up": up, "title": title, "detail": detail})
    return out


def finish(db: Session, user: User, slug: str, duration_seconds: int | None, feel: str | None) -> dict[str, Any]:
    s = find_session(db, user, slug)
    logs = _logs(db, user, s)
    now = clock.now()
    seconds = duration_seconds if duration_seconds is not None else s.minutes * 60
    result = db.scalar(select(SessionResult).where(SessionResult.user_id == user.id, SessionResult.session_id == s.id))
    if result is None:
        result = SessionResult(user_id=user.id, session_id=s.id)
        db.add(result)
    result.started_at = now - dt.timedelta(seconds=seconds)
    result.finished_at = now
    result.duration_seconds = seconds
    result.volume = sum((log.weight or 0) * (log.reps or 0) for log in logs)
    result.highlights = _highlights(db, user, s, logs)
    result.coach_note = ""  # written by the coach once the AI features exist
    if feel is not None:
        result.feel = feel
    s.status = "done"
    db.commit()
    return result_view(db, user, slug)


def set_feel(db: Session, user: User, slug: str, feel: str | None) -> dict[str, Any]:
    s = find_session(db, user, slug)
    result = db.scalar(select(SessionResult).where(SessionResult.user_id == user.id, SessionResult.session_id == s.id))
    if result is None:
        raise NotFound(slug)
    result.feel = feel
    db.commit()
    return {"feel": feel}


def stop(db: Session, user: User, slug: str) -> None:
    """Discard a running session: no sets, no result, swaps forgotten; it stays planned. A finished one is kept."""
    s = find_session(db, user, slug)
    if s.status == "done":
        raise Conflict("Session already finished")
    db.execute(delete(SetLog).where(SetLog.user_id == user.id, SetLog.session_id == s.id))
    db.execute(delete(SessionResult).where(SessionResult.user_id == user.id, SessionResult.session_id == s.id))
    s.content = {k: v for k, v in s.content.items() if k != "swaps"}
    db.commit()

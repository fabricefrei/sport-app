"""Workouts logged in the app, for other apps on the phone: the Android app writes them into Health Connect with an
estimate of the active calories (js/components/health-export.js, HealthWriter.java). Made for a health insurer's bonus
app that counts active calories.

Only what no device recorded: a Garmin, FIT or Health Connect recording reaches other apps by its own way, and the same
workout must not count twice. Active calories are what the workout burned on top of resting, so one MET is taken off.
Without a body weight there is no estimate, and nothing is given out.
"""
import datetime as dt
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Activity, PlannedSession, SessionResult, SetLog, User
from app.services import body_weight, clock, garmin_sync

DAYS = 28  # Health Connect shows the phone 30 days of other apps' numbers, which are compared before writing
MIN_KCAL = 10
AFTER_LAST_SET = dt.timedelta(minutes=10)  # a clock that was forgotten does not burn anything

# METs of the Compendium of Physical Activities. Gym: "multiple exercises, 8-15 reps", and "squats, deadlift, slow or
# explosive effort" for a session that felt hard. The others: a moderate pace, on the low side.
GYM, GYM_HARD, STRETCHING = 3.5, 5.0, 2.3
METS = {"run": 7.0, "ride": 6.8, "swim": 5.8, "row": 4.8, "walk": 3.5, "hike": 5.3, "ski": 6.8}
OTHER = 4.0
# With a distance: kcal per kg and km on top of resting (ACSM: 0.2 and 0.1 ml oxygen per kg and metre).
PER_KM = {"run": 1.0, "walk": 0.5}
MAX_MET = 15.0  # a mistyped distance is no world record

# android.health.connect.datatypes.ExerciseSessionType, the numbers of services/health_connect.py
TYPES = {"run": 33, "ride": 4, "swim": 49, "row": 31, "walk": 53, "hike": 21, "ski": 38}
STRENGTH, STRETCH, OTHER_TYPE = 45, 46, 58


def active_kcal(kind: str, sport: str, hours: float, kg: float, distance_km: float | None = None,
                feel: str | None = None) -> int:
    """1 MET is 1 kcal per kg and hour."""
    if kind == "strength":
        met = GYM_HARD if feel in ("hard", "too_hard") else GYM
    elif kind == "mobility":
        met = STRETCHING
    else:
        met = METS.get(sport, OTHER)
        if distance_km and sport in PER_KM:
            return round(kg * min(PER_KM[sport] * distance_km, (MAX_MET - 1) * hours))
    return round((met - 1) * kg * hours)


def _type(kind: str, sport: str) -> int:
    return {"strength": STRENGTH, "mobility": STRETCH}.get(kind) or TYPES.get(sport, OTHER_TYPE)


def _recorded(db: Session, user: User, a: Activity, end: dt.datetime) -> bool:
    if garmin_sync.overlapping(db, user, a.start, end, garmin_sync.RECORDED):
        return True
    return a.matched_session_id is not None and db.scalar(select(Activity.id).where(
        Activity.user_id == user.id, Activity.matched_session_id == a.matched_session_id,
        Activity.source.in_(garmin_sync.RECORDED)).limit(1)) is not None


def view(db: Session, user: User) -> dict[str, Any]:
    """`items` is everything Health Connect should hold from this app since `since`: what is missing there is written,
    what is not in the list any more is taken out."""
    now = clock.now()
    since = now - dt.timedelta(days=DAYS)
    out: dict[str, Any] = {"since": since.isoformat(), "needsWeight": body_weight.latest(db, user) is None, "items": []}
    if out["needsWeight"]:
        return out
    rows = db.execute(
        select(Activity, PlannedSession.sport, SessionResult.feel)
        .outerjoin(PlannedSession, PlannedSession.id == Activity.matched_session_id)
        .outerjoin(SessionResult, SessionResult.session_id == PlannedSession.id)
        .where(Activity.user_id == user.id, Activity.source == "manual", Activity.start >= since)
        .order_by(Activity.start, Activity.id)).all()
    last_sets = dict(db.execute(
        select(SetLog.session_id, func.max(SetLog.done_at)).where(
            SetLog.user_id == user.id, SetLog.session_id.in_([a.matched_session_id for a, _, _ in rows]))
        .group_by(SetLog.session_id)).all())
    before = since
    for a, sport, feel in rows:
        by_hand = bool(a.metrics.get("by_hand"))
        length = dt.timedelta(seconds=a.metrics.get("duration_s") or a.minutes * 60)
        start, end = a.start, a.start + length
        if _recorded(db, user, a, end):
            continue
        last = last_sets.get(a.matched_session_id)
        if a.kind == "strength" and last is not None and last > start:
            end = min(end, last + AFTER_LAST_SET)
        if by_hand and start < before and before + length <= now:  # ticked off later, all of them stand at 18:00
            start, end = before, before + length
        kg = body_weight.on(db, user, clock.local(start).date())
        kcal = active_kcal(a.kind, sport or "", (end - start).total_seconds() / 3600, kg, a.distance_km,
                           feel or a.metrics.get("feel"))
        if kcal < MIN_KCAL:
            continue
        before = max(before, end)
        out["items"].append({"id": f"sport-{a.id}", "type": _type(a.kind, sport or ""), "title": a.title,
                             "start": start.isoformat(), "end": end.isoformat(), "kcal": kcal, "byHand": by_hand})
    return out

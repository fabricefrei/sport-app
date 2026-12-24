"""Workouts logged in the app, for other apps on the phone: the Android app writes them into Health Connect with an
estimate of the active calories (js/components/health-export.js, HealthWriter.java). Made for a health insurer's bonus
app that counts active calories.

The same workout must not count twice (the owner, 2026-12-24), and a recording from a watch reaches other apps by its own
way. So: what a device recorded is never given out, also when the recording comes in after the workout was ticked off.
A session logged live waits until the import had its chance. One only ticked off by hand is often one the watch
recorded, and its time is a guess: it goes out only when the user says so. The user can switch every workout on or off.

Active calories are what the workout burned on top of resting, so one MET is taken off. Without a body weight there is
no estimate, and nothing is given out.
"""
import datetime as dt
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Activity, Integration, PlannedSession, SessionResult, SetLog, User
from app.services import activities, body_weight, clock, fmt, garmin_sync
from app.services.plan import NotFound

DAYS = 28  # Health Connect shows the phone 30 days of other apps' numbers, which are compared before writing
MIN_KCAL = 10
WAIT = dt.timedelta(hours=3)  # a watch hands its recording on within this time, normally in minutes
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


def _recording(a: Activity, sport: str, end: dt.datetime, recordings: list[Activity]) -> Activity | None:
    """The device's recording of this workout: matched to the same session, the same kind of training
    on the same day, or at the same time for half of it (not asked of one ticked off by hand: its time is made up)."""
    day = clock.local(a.start).date()
    for r in recordings:
        if a.matched_session_id is not None and r.matched_session_id == a.matched_session_id:
            return r
        if not a.metrics.get("by_hand") and (min(end, garmin_sync.end_of(r)) - max(a.start, r.start)) * 2 >= end - a.start:
            return r
        other = garmin_sync.sport_for(str(r.metrics.get("sport") or ""))
        if r.kind == a.kind and clock.local(r.start).date() == day and (not sport or not other or sport == other):
            return r
    return None


def _deleted_recording(user: User, a: Activity, end: dt.datetime) -> bool:
    """A recording the user deleted here still stands in the app of the watch."""
    day = clock.local(a.start).date()
    return any((min(end, hi) - max(a.start, lo)) * 2 >= end - a.start
               or (a.metrics.get("by_hand") and clock.local(lo).date() == day)
               for lo, hi in garmin_sync.removed_spans(user))


def _import_seen(db: Session, user: User) -> dt.datetime | None:
    """Until when Garmin's recordings are in: now without Garmin, None when no import has worked yet."""
    from app.services import integrations  # late: it imports the Garmin import

    if not integrations.garmin_connected(user):
        return clock.now()
    row = db.scalar(select(Integration).where(Integration.user_id == user.id, Integration.kind == "garmin"))
    last = (row.data or {}).get("last_sync") if row else None
    return dt.datetime.fromisoformat(last) if last else None


def choose(db: Session, user: User, activity_id: int, share: bool) -> dict[str, Any]:
    a = db.get(Activity, activity_id)
    if a is None or a.user_id != user.id or a.source != "manual":
        raise NotFound(str(activity_id))
    a.metrics = {**a.metrics, "share": share}
    db.commit()
    return view(db, user)


def view(db: Session, user: User) -> dict[str, Any]:
    """`items` is everything Health Connect should hold from this app since `since`: what is missing there is written,
    what is not in the list any more is taken out. `workouts` is the list the user chooses from, newest first."""
    now = clock.now()
    since = now - dt.timedelta(days=DAYS)
    out: dict[str, Any] = {"since": since.isoformat(), "needsWeight": body_weight.latest(db, user) is None,
                           "items": [], "workouts": []}
    if out["needsWeight"]:
        return out
    rows = db.execute(
        select(Activity, PlannedSession.sport, SessionResult.feel)
        .outerjoin(PlannedSession, PlannedSession.id == Activity.matched_session_id)
        .outerjoin(SessionResult, SessionResult.session_id == PlannedSession.id)
        .where(Activity.user_id == user.id, Activity.source == "manual", Activity.start >= since)
        .order_by(Activity.start, Activity.id)).all()
    recordings = list(db.scalars(select(Activity).where(
        Activity.user_id == user.id, Activity.source.in_(garmin_sync.RECORDED),
        Activity.start >= since - dt.timedelta(days=8)).order_by(Activity.start)))
    last_sets = dict(db.execute(
        select(SetLog.session_id, func.max(SetLog.done_at)).where(
            SetLog.user_id == user.id, SetLog.session_id.in_([a.matched_session_id for a, _, _ in rows]))
        .group_by(SetLog.session_id)).all())
    seen = _import_seen(db, user)
    before = since
    for a, sport, feel in rows:
        sport = sport or ""
        by_hand = bool(a.metrics.get("by_hand"))
        length = dt.timedelta(seconds=a.metrics.get("duration_s") or a.minutes * 60)
        start, end = a.start, a.start + length
        if length <= dt.timedelta(0):
            continue
        recording = _recording(a, sport, end, recordings)
        deleted = recording is None and _deleted_recording(user, a, end)
        last = last_sets.get(a.matched_session_id)
        if a.kind == "strength" and last is not None and last > start:
            end = min(end, last + AFTER_LAST_SET)
        kg = body_weight.on(db, user, clock.local(start).date())
        kcal = active_kcal(a.kind, sport, (end - start).total_seconds() / 3600, kg, a.distance_km,
                           feel or a.metrics.get("feel"))
        if kcal < MIN_KCAL:
            continue
        chosen = a.metrics.get("share")
        note = ""
        if recording is not None or deleted:
            state = "recorded"
            note = f"Recorded by {activities.source_text(recording)}" if recording else "Recorded by a device"
        elif not (chosen if chosen is not None else not by_hand):
            state = "off"
            note = "Ticked off by hand" if by_hand and chosen is None else ""
        elif chosen is None and (now < end + WAIT or seen is None or seen < end + WAIT):
            state, note = "waiting", "Waits for a recording from your watch first"
        else:
            state = "on"
        name = f"sport-{a.id}"
        out["workouts"].insert(0, {"id": a.id, "name": name, "title": a.title, "kcal": kcal, "state": state, "note": note,
                                   "day": fmt.day_month(clock.local(a.start).date())})
        if state != "on":
            continue
        if by_hand and start < before and before + length <= now:  # ticked off later, all of them stand at 18:00
            start, end = before, before + length
        before = max(before, end)
        out["items"].append({"id": name, "type": _type(a.kind, sport), "title": a.title, "start": start.isoformat(),
                             "end": end.isoformat(), "kcal": kcal, "byHand": by_hand})
    return out

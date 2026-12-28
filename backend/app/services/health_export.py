"""Workouts logged in the app, for other apps on the phone: the Android app writes them into Health Connect with an
estimate of the active calories (js/components/health-export.js, HealthWriter.java). Made for a health insurer's bonus
app that counts active calories.

The same workout must not count twice (the owner, 2026-12-24), and a recording from a watch reaches other apps by its own
way. So: what a device recorded is not given out, whatever the user chose. A finished workout goes out at once (the owner,
2026-12-27; before, it waited hours for a recording that might still come): when its recording is imported later, the
workout leaves the list and the phone takes its own entry out again.

The user decides once per kind of training (gym, stretching, each sport), asked after the first workout of that kind:
always, or by hand. Until then nothing of the kind goes out. "Always" starts with that workout; every single workout
can be switched on or off.

Active calories are what the workout burned on top of resting, so one MET is taken off. Without a body weight there is
no estimate, and nothing is given out.
"""
import datetime as dt
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Activity, Integration, PlannedSession, SessionResult, SetLog, User
from app.services import activities, body_weight, clock, fmt, garmin_sync, sports
from app.services.plan import NotFound

DAYS = 28  # Health Connect shows the phone 30 days of other apps' numbers, which are compared before writing
MIN_KCAL = 10
RULES = "health_export"  # the Integration row with {"rules": {kind: {"rule": "always" | "manual", "since": time}}}
AFTER_LAST_SET = dt.timedelta(minutes=10)  # a clock that was forgotten does not burn anything

# METs of the Compendium of Physical Activities. Gym: "multiple exercises, 8-15 reps", and "squats, deadlift, slow or
# explosive effort" for a session that felt hard. Every other sport has its own in data/seed/sports.json, a moderate pace,
# on the low side; one logged as easy counts less, one logged as hard does not count more (the estimate stays low).
GYM, GYM_HARD, STRETCHING = 3.5, 5.0, 2.3
OTHER = 4.0
EASY = 0.75  # of the part above resting
# With a distance: kcal per kg and km on top of resting (ACSM: 0.2 and 0.1 ml oxygen per kg and metre).
PER_KM = {"run": 1.0, "walk": 0.5}
MAX_MET = 15.0  # a mistyped distance is no world record

# android.health.connect.datatypes.ExerciseSessionType, the numbers of services/health_connect.py (sports: `health`)
STRENGTH, STRETCH, OTHER_TYPE = 45, 46, 58
# The kinds the user decides on, as the app names them
KINDS = {"strength": "Gym sessions", "mobility": "Stretching", "run": "Runs", "ride": "Rides", "swim": "Swims",
         "row": "Rowing", "walk": "Walks", "hike": "Hikes", "ski": "Skiing", "other": "Other workouts"}


def active_kcal(kind: str, sport: str, hours: float, kg: float, distance_km: float | None = None,
                feel: str | None = None, intensity: str | None = None, known: dict[str, Any] | None = None) -> int:
    """1 MET is 1 kcal per kg and hour. `known`: the sport's entry, for one that is not in the list."""
    if kind == "strength":
        met = GYM_HARD if feel in ("hard", "too_hard") else GYM
    elif kind == "mobility":
        met = STRETCHING
    else:
        known = known or sports.get(sport) or {}
        met = known.get("met", OTHER)
        if distance_km and sport in PER_KM:
            return round(kg * min(PER_KM[sport] * distance_km, (MAX_MET - 1) * hours))
        hours *= known.get("part", 1.0) * (EASY if intensity == "easy" else 1.0)
    return round((met - 1) * kg * hours)


def _type(kind: str, sport: str, known: dict[str, Any] | None = None) -> int:
    known = known or sports.get(sport)
    return known["health"] if known else {"strength": STRENGTH, "mobility": STRETCH}.get(kind, OTHER_TYPE)


def _title(kind: str, sport: str, known: dict[str, Any] | None = None) -> str:
    """Health Connect names the sport of the type itself and puts the title behind it, and the sport is enough (the owner,
    2026-12-28). So only one it has no name for ("Other workout") gets a title: the sport's name, never the workout's."""
    if _type(kind, sport, known) != OTHER_TYPE:
        return ""
    known = known or sports.get(sport)
    return known["name"] if known else sports.label(sport).capitalize()


def _kind(kind: str, sport: str | None) -> str:
    return kind if kind in ("strength", "mobility") else sport if sport in KINDS else "other"


def _rules_row(db: Session, user: User) -> Integration | None:
    return db.scalar(select(Integration).where(Integration.user_id == user.id, Integration.kind == RULES))


def _why_off(a: Activity, rule: dict[str, str] | None) -> str:
    """Nothing is left out without a word (the owner, 2026-12-27: sharing seemed not to work, and the app did not say why)."""
    if rule is None:
        return "Not shared, you were not asked yet"
    if "share" not in a.metrics and rule["rule"] == "always":
        return "Not shared, done before you chose Always"
    return "Not shared"


def _by_rule(a: Activity, rule: dict[str, str] | None) -> bool:
    return bool(rule) and rule["rule"] == "always" and a.created_at >= dt.datetime.fromisoformat(rule["since"])


def _set_rule(db: Session, user: User, kind: str, rule: str) -> None:
    row = _rules_row(db, user)
    if row is None:
        row = Integration(user_id=user.id, kind=RULES, status="ok", detail="", data={})
        db.add(row)
    rules = dict((row.data or {}).get("rules") or {})
    old = rules.get(kind)
    if old and old["rule"] == rule:
        return
    # What the old rule gave out stays given out: it did happen.
    for a, sport in db.execute(_logged(user).add_columns(PlannedSession.sport)).all():
        if _kind(a.kind, sport) == kind and _by_rule(a, old) and "share" not in a.metrics:
            a.metrics = {**a.metrics, "share": True}
    rules[kind] = {"rule": rule, "since": clock.now().isoformat()}
    row.data = {**(row.data or {}), "rules": rules}


def _logged(user: User):
    """The workouts of the last weeks that no device recorded, with the session they belong to."""
    return (select(Activity).outerjoin(PlannedSession, PlannedSession.id == Activity.matched_session_id)
            .where(Activity.user_id == user.id, Activity.source == "manual",
                   Activity.start >= clock.now() - dt.timedelta(days=DAYS)))


def _place(start: dt.datetime, length: dt.timedelta, taken: list[tuple[dt.datetime, dt.datetime]], now: dt.datetime
           ) -> dt.datetime:
    """Where one ticked off or logged later stands: its time is a guess, so it takes the free stretch of its day next to
    the others. Two at the same time would count as one."""
    day = clock.local(start).date()
    first, last = clock.at(day, 0), min(clock.at(day + dt.timedelta(days=1), 0), now)

    def free(at: dt.datetime) -> bool:
        return first <= at and at + length <= last and all(at + length <= lo or at >= hi for lo, hi in taken)
    return next((at for at in (start, *sorted(hi for _, hi in taken), *sorted((lo - length for lo, _ in taken), reverse=True))
                 if free(at)), start)


def _recording(a: Activity, sport: str, end: dt.datetime, recordings: list[Activity]) -> Activity | None:
    """The device's recording of this workout: matched to the same session, the same kind of training
    on the same day, or at the same time for half of it (not asked of one ticked off by hand: its time is made up)."""
    day = clock.local(a.start).date()
    for r in recordings:
        if a.matched_session_id is not None and r.matched_session_id == a.matched_session_id:
            return r
        if not a.metrics.get("by_hand") and (min(end, garmin_sync.end_of(r)) - max(a.start, r.start)) * 2 >= end - a.start:
            return r
        if a.metrics.get("intensity"):  # logged on top of the plan: any sport of the list, whatever the device calls its kind
            mine, its = sports.of(a, sport), sports.of(r)
            if clock.local(r.start).date() == day and (sports.alike(mine, its) if mine and its else r.kind == a.kind):
                return r
            continue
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


def choose(db: Session, user: User, activity_id: int, share: bool, rule: str | None = None) -> dict[str, Any]:
    """Switch one workout on or off; with `rule` also say what holds for this kind of training from now on."""
    a = db.get(Activity, activity_id)
    if a is None or a.user_id != user.id or a.source != "manual":
        raise NotFound(str(activity_id))
    if rule:
        planned = db.get(PlannedSession, a.matched_session_id) if a.matched_session_id else None
        _set_rule(db, user, _kind(a.kind, planned.sport if planned else ""), rule)
    a.metrics = {**a.metrics, "share": share}
    db.commit()
    return view(db, user)


def set_rule(db: Session, user: User, kind: str, rule: str) -> dict[str, Any]:
    if kind not in KINDS:
        raise NotFound(kind)
    _set_rule(db, user, kind, rule)
    db.commit()
    return view(db, user)


def view(db: Session, user: User) -> dict[str, Any]:
    """`items` is everything Health Connect should hold from this app since `since`: what is missing there is written,
    what is not in the list any more is taken out. The `title` there is a sport or empty (`_title`). `workouts` is the list the user
    chooses from, newest first; without a body weight they carry no kcal and nothing is given out. `state`: on, off, small (too few calories) or recorded (by a
    device), `note` says why one is not given out. `rules` are the kinds of training decided on or done
    lately, `rule` null until the user was asked."""
    now = clock.now()
    since = now - dt.timedelta(days=DAYS)
    weighed = body_weight.latest(db, user) is not None
    out: dict[str, Any] = {"since": since.isoformat(), "needsWeight": not weighed, "items": [], "workouts": []}
    row = _rules_row(db, user)
    rules = (row.data or {}).get("rules") or {} if row else {}
    rows = db.execute(
        _logged(user).add_columns(PlannedSession.sport, PlannedSession.slug, SessionResult.feel)
        .outerjoin(SessionResult, SessionResult.session_id == PlannedSession.id)
        .order_by(Activity.start, Activity.id)).all()
    recordings = list(db.scalars(select(Activity).where(
        Activity.user_id == user.id, Activity.source.in_(garmin_sync.RECORDED),
        Activity.start >= since - dt.timedelta(days=8)).order_by(Activity.start)))
    last_sets = dict(db.execute(
        select(SetLog.session_id, func.max(SetLog.done_at)).where(
            SetLog.user_id == user.id, SetLog.session_id.in_([a.matched_session_id for a, *_ in rows]))
        .group_by(SetLog.session_id)).all())
    kinds = set(rules)
    ready_now: list[tuple[dict[str, Any], dt.datetime, dt.datetime]] = []
    for a, sport, session, feel in rows:
        sport = sport or ""
        kind = _kind(a.kind, sport)
        known = sports.of(a, sport) if a.metrics.get("intensity") or a.metrics.get("sport") else None
        if known:
            sport = known["key"]
        rule = rules.get(kind)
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
        kcal = active_kcal(a.kind, sport, (end - start).total_seconds() / 3600,
                           body_weight.on(db, user, clock.local(start).date()), a.distance_km,
                           feel or a.metrics.get("feel"), a.metrics.get("intensity"), known) if weighed else None
        kinds.add(kind)
        note = ""
        if recording is not None or deleted:
            state = "recorded"
            note = f"Recorded by {activities.source_text(recording)}" if recording else "Recorded by a device"
        elif kcal is not None and kcal < MIN_KCAL:
            state, note = "small", f"Not shared, under {MIN_KCAL} kcal"
        elif not a.metrics.get("share", _by_rule(a, rule)):
            state, note = "off", _why_off(a, rule)
        else:
            state, note = "on", "" if weighed else "Not written, your body weight is missing"
        name = f"sport-{a.id}"
        out["workouts"].insert(0, {"id": a.id, "name": name, "title": a.title, "kcal": kcal, "state": state, "note": note,
                                   "day": fmt.day_month(clock.local(a.start).date()), "session": session,
                                   "kind": KINDS[kind], "rule": rule["rule"] if rule else None})
        if state != "on" or kcal is None:
            continue
        ready_now.append(({"id": name, "type": _type(a.kind, sport, known), "title": _title(a.kind, sport, known), "kcal": kcal,
                           "byHand": by_hand}, start, end))
    taken = [(start, end) for item, start, end in ready_now if not item["byHand"]]  # these times are true
    for item, start, end in ready_now:
        if item["byHand"]:
            length = end - start
            start = _place(start, length, taken, now)
            end = start + length
            taken.append((start, end))
        out["items"].append({**item, "start": start.isoformat(), "end": end.isoformat()})
    out["rules"] = [{"kind": k, "label": label, "rule": rules[k]["rule"] if k in rules else None}
                    for k, label in KINDS.items() if k in kinds]
    return out

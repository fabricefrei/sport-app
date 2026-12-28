"""Workouts logged in the app, for other apps on the phone: the Android app writes them into Health Connect with an
estimate of the active calories (js/components/health-export.js, HealthWriter.java). Made for a health insurer's bonus
app that counts active calories.

The same workout must not count twice (the owner, 2026-12-24). A finished workout goes out at once (the owner, 2026-12-27).
That a device recorded it as well is no reason to take it back: the recording may never reach Health Connect, or without
its active calories. Only the phone can see that, so it decides (the owner, 2026-12-28): the entry goes once another app's
active calories for this workout are there. For that each item says when the device recorded it (`recording`). One ticked
off by hand is replaced here by its recording (garmin_sync.claim_session); the recording then stands for it under the same
name (`stands_for` in its metrics).

The user decides once per kind of training (gym, stretching, each sport), asked after the first workout of that kind:
always, or by hand. Until then nothing of the kind goes out. "Always" starts with that workout; every single workout
can be switched on or off.

Active calories are what the workout burned on top of resting, so one MET is taken off. Without a body weight there is
no estimate, and nothing is given out.
"""
import datetime as dt
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.models import Activity, Integration, PlannedSession, SessionResult, SetLog, User
from app.services import body_weight, clock, fmt, garmin_sync, sports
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


def _sport(a: Activity, planned: str) -> tuple[str, dict[str, Any] | None]:
    """The sport of a workout and its entry in the list: what was chosen or recorded, else the plan's."""
    known = sports.of(a, planned) if a.metrics.get("intensity") or a.metrics.get("sport") else None
    return (known["key"] if known else planned), known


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


def _shared(a: Activity, rule: dict[str, str] | None) -> bool:
    return bool(a.metrics.get("share", _by_rule(a, rule)))


def stand_in(db: Session, user: User, a: Activity, sport: str | None) -> dict[str, Any]:
    """What a recording that replaces this workout ticked off by hand keeps of it: its name in Health Connect, when it was
    shared. Whether it still has to stand there is up to the phone."""
    row = _rules_row(db, user)
    rules = (row.data or {}).get("rules") or {} if row else {}
    return {"stands_for": a.id, "share": True} if _shared(a, rules.get(_kind(a.kind, sport))) else {}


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
    """The workouts of the last weeks that were logged in the app, with the session they belong to; also those whose
    recording took their place."""
    return (select(Activity).outerjoin(PlannedSession, PlannedSession.id == Activity.matched_session_id)
            .where(Activity.user_id == user.id, or_(Activity.source == "manual", Activity.metrics.has_key("stands_for")),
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


Span = tuple[dt.datetime, dt.datetime]


def _same_workout(a: Activity, end: dt.datetime, r: Activity) -> bool:
    """Matched to the same session, or at the same time for half of it (not asked of one ticked off by hand: its time is
    made up)."""
    if r is a or a.matched_session_id is not None and r.matched_session_id == a.matched_session_id:
        return True
    return not a.metrics.get("by_hand") and (min(end, garmin_sync.end_of(r)) - max(a.start, r.start)) * 2 >= end - a.start


def _same_day(a: Activity, sport: str, r: Activity) -> bool:
    """The same kind of training on the same day."""
    if clock.local(r.start).date() != clock.local(a.start).date():
        return False
    if a.metrics.get("intensity"):  # logged on top of the plan: any sport of the list, whatever the device calls its kind
        mine, its = sports.of(a, sport), sports.of(r)
        return sports.alike(mine, its) if mine and its else r.kind == a.kind
    other = garmin_sync.sport_for(str(r.metrics.get("sport") or ""))
    return r.kind == a.kind and (not sport or not other or sport == other)


def _recorded(user: User, logged: list[tuple[Activity, str, dt.datetime]], recordings: list[Activity]) -> dict[int, Span]:
    """When a device recorded these workouts (with their sport and end), by activity id. One recording that only shares the
    day stands for one workout: its calories are not those of a second one."""
    out: dict[int, Span] = {}
    used: set[int] = set()
    for a, _, end in logged:
        if r := next((r for r in recordings if _same_workout(a, end, r)), None):
            out[a.id] = r.start, garmin_sync.end_of(r)
            used.add(r.id)
    for a, sport, _ in logged:
        if a.id not in out and (r := next((r for r in recordings if r.id not in used and _same_day(a, sport, r)), None)):
            out[a.id] = r.start, garmin_sync.end_of(r)
            used.add(r.id)
    removed = garmin_sync.removed_spans(user)  # deleted here, but it still stands in the app of the watch
    for a, _, end in logged:
        if a.id not in out and (span := next(((lo, hi) for lo, hi in removed if (min(end, hi) - max(a.start, lo)) * 2 >= end - a.start
                                              or a.metrics.get("by_hand") and clock.local(lo).date() == clock.local(a.start).date()), None)):
            out[a.id] = span
    return out


def choose(db: Session, user: User, activity_id: int, share: bool, rule: str | None = None) -> dict[str, Any]:
    """Switch one workout on or off; with `rule` also say what holds for this kind of training from now on."""
    a = db.get(Activity, activity_id)
    if a is None or a.user_id != user.id or a.source != "manual" and "stands_for" not in a.metrics:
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
    what is not in the list any more is taken out. The `title` there is a sport or empty (`_title`). `recording`: when a
    device recorded the workout; the phone leaves it out if another app's active calories for it are there. `workouts` is
    the list the user chooses from, newest first; without a body weight they carry no kcal and nothing is given out.
    `state`: on, off or small (too few calories), the phone adds recorded (another app's calories are there); `note` says
    why one is not given out. `rules` are the kinds of training decided on or done lately, `rule` null until the user was
    asked."""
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
    logged = []
    for a, planned_sport, session, feel in rows:
        length = dt.timedelta(seconds=a.metrics.get("duration_s") or a.minutes * 60)
        if length <= dt.timedelta(0):
            continue
        sport, known = _sport(a, planned_sport or "")
        logged.append((a, sport, known, planned_sport or "", session, feel, a.start + length))
    recorded = _recorded(user, [(a, sport, end) for a, sport, _, _, _, _, end in logged], recordings)
    for a, sport, known, planned_sport, session, feel, end in logged:
        kind = _kind(a.kind, planned_sport)
        rule = rules.get(kind)
        start, recording = a.start, recorded.get(a.id)
        by_hand = bool(a.metrics.get("by_hand"))
        last = last_sets.get(a.matched_session_id)
        if a.kind == "strength" and last is not None and last > start:
            end = min(end, last + AFTER_LAST_SET)
        kcal = active_kcal(a.kind, sport, (end - start).total_seconds() / 3600,
                           body_weight.on(db, user, clock.local(start).date()), a.distance_km,
                           feel or a.metrics.get("feel"), a.metrics.get("intensity"), known) if weighed else None
        if by_hand and recording:
            start, end = recording  # the true time
        kinds.add(kind)
        note = ""
        if kcal is not None and kcal < MIN_KCAL:
            state, note = "small", f"Not shared, under {MIN_KCAL} kcal"
        elif not _shared(a, rule):
            state, note = "off", _why_off(a, rule)
        else:
            state, note = "on", "" if weighed else "Not written, your body weight is missing"
        name = f"sport-{a.metrics.get('stands_for', a.id)}"
        out["workouts"].insert(0, {"id": a.id, "name": name, "title": a.title, "kcal": kcal, "state": state, "note": note,
                                   "day": fmt.day_month(clock.local(a.start).date()), "session": session,
                                   "kind": KINDS[kind], "rule": rule["rule"] if rule else None})
        if state != "on" or kcal is None:
            continue
        ready_now.append(({"id": name, "type": _type(a.kind, sport, known), "title": _title(a.kind, sport, known), "kcal": kcal,
                           "byHand": by_hand, "recording": {"start": recording[0].isoformat(), "end": recording[1].isoformat()}
                           if recording else None}, start, end))
    taken = [(start, end) for item, start, end in ready_now if not item["byHand"] or item["recording"]]  # these times are true
    for item, start, end in ready_now:
        if item["byHand"] and not item["recording"]:
            length = end - start
            start = _place(start, length, taken, now)
            end = start + length
            taken.append((start, end))
        out["items"].append({**item, "start": start.isoformat(), "end": end.isoformat()})
    out["rules"] = [{"kind": k, "label": label, "rule": rules[k]["rule"] if k in rules else None}
                    for k, label in KINDS.items() if k in kinds]
    return out

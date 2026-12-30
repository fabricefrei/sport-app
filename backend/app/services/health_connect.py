"""Health Connect import: recordings any watch or app put into Android's health store (Withings, Samsung Health,
Google Fit, ...), for people without Garmin.

Only the Android app can read that store, and only while it is open: it lists the recordings of the last 30 days,
asks here which ones are new (`wanted`) and sends those one by one (`import_session`). Summary numbers are kept,
the samples are not; a GPS route is never read on the phone. The same workout often exists twice (Garmin and
several phone apps all write it), so a recording that overlaps one the app has is left out.
"""
import datetime as dt
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.integrations.fit import FitFile
from app.integrations.workout_metrics import summarize
from app.models import Activity, Integration, User
from app.schemas.health import HealthSessionIn, HealthSpanIn
from app.services import clock, garmin_sync
from app.services.training import Conflict

KIND = "health_connect"  # the Integration row
SOURCE = garmin_sync.HEALTH  # Activity.source
HOLD_S = 120  # a watch may note the heart rate only every minute or two: a value counts this long
MIN_MINUTES = 5
MIN_WALK_MINUTES = 15  # phones record every short walk by themselves

# android.health.connect.datatypes.ExerciseSessionType -> (sport word as Garmin names it, title without one)
TYPES: dict[int, tuple[str, str]] = {
    1: ("badminton", "Badminton"), 2: ("baseball", "Baseball"), 3: ("basketball", "Basketball"),
    4: ("cycling", "Ride"), 5: ("indoor_cycling", "Indoor ride"), 6: ("boot_camp", "Boot camp"),
    7: ("boxing", "Boxing"), 8: ("strength_training", "Calisthenics"), 9: ("cricket", "Cricket"),
    10: ("dancing", "Dancing"), 11: ("exercise_class", "Exercise class"), 12: ("fencing", "Fencing"),
    13: ("american_football", "American football"), 14: ("australian_football", "Australian football"),
    15: ("frisbee", "Frisbee"), 16: ("golf", "Golf"), 17: ("breathwork", "Breathing"), 18: ("gymnastics", "Gymnastics"),
    19: ("handball", "Handball"), 20: ("hiit", "HIIT"), 21: ("hiking", "Hike"), 22: ("ice_hockey", "Ice hockey"),
    23: ("ice_skating", "Ice skating"), 24: ("martial_arts", "Martial arts"), 25: ("paddling", "Paddling"),
    26: ("paragliding", "Paragliding"), 27: ("pilates", "Pilates"), 28: ("racquetball", "Racquetball"),
    29: ("climbing", "Climbing"), 30: ("roller_hockey", "Roller hockey"), 31: ("rowing", "Rowing"),
    32: ("rugby", "Rugby"), 33: ("running", "Run"), 34: ("treadmill_running", "Treadmill run"),
    35: ("sailing", "Sailing"), 36: ("diving", "Diving"), 37: ("skating", "Skating"), 38: ("skiing", "Skiing"),
    39: ("snowboarding", "Snowboarding"), 40: ("snowshoeing", "Snowshoeing"), 41: ("soccer", "Soccer"),
    42: ("softball", "Softball"), 43: ("squash", "Squash"), 44: ("stair_climbing", "Stairs"),
    45: ("strength_training", "Strength training"), 46: ("stretching", "Stretching"), 47: ("surfing", "Surfing"),
    48: ("open_water_swimming", "Open water swim"), 49: ("lap_swimming", "Swim"),
    50: ("table_tennis", "Table tennis"), 51: ("tennis", "Tennis"), 52: ("volleyball", "Volleyball"),
    53: ("walking", "Walk"), 54: ("water_polo", "Water polo"), 55: ("strength_training", "Weightlifting"),
    56: ("wheelchair", "Wheelchair"), 57: ("yoga", "Yoga"), 59: ("stair_climbing", "Stairs"),
    60: ("elliptical", "Elliptical"), 61: ("indoor_rowing", "Rowing machine"),
}
OTHER = ("other", "Workout")

APPS = {
    "com.withings.wiscale2": "Withings", "com.google.android.apps.fitness": "Google Fit",
    "com.fitbit.FitbitMobile": "Fitbit", "com.sec.android.app.shealth": "Samsung Health",
    "com.garmin.android.apps.connectmobile": "Garmin Connect", "com.strava": "Strava",
    "com.huami.watch.hmwatchmanager": "Zepp", "com.xiaomi.wearable": "Mi Fitness",
    "fi.polar.polarflow": "Polar Flow", "com.runtastic.android": "adidas Running",
}


def _row(db: Session, user: User) -> Integration | None:
    return db.scalar(select(Integration).where(Integration.user_id == user.id, Integration.kind == KIND))


def _synced(row: Integration) -> None:
    row.status = "connected"
    row.detail = f"Last sync {clock.now().astimezone(clock.tz()).strftime('%d %b %H:%M')}"


def connect(db: Session, user: User) -> None:
    row = _row(db, user)
    if row is None:
        row = Integration(user_id=user.id, kind=KIND, status="off", detail="", data={})
        db.add(row)
    row.status, row.detail = "connected", "Connected. The first sync is running."
    db.commit()


def disconnect(db: Session, user: User) -> None:
    """The phone stops sending (its next `wanted` is refused). Imported activities stay."""
    row = _row(db, user)
    if row is not None:
        row.status, row.detail = "off", "Disconnected. Imported data is kept."
        db.commit()


def _connected(db: Session, user: User) -> Integration:
    row = _row(db, user)
    if row is None or row.status == "off":
        raise Conflict("Health Connect is not connected. Connect it in Settings, Connections.")
    return row


def _too_short(s: HealthSpanIn) -> bool:
    minutes = (s.end - s.start).total_seconds() / 60
    return minutes < (MIN_WALK_MINUTES if s.type == 53 else MIN_MINUTES)


def _is_new(db: Session, user: User, s: HealthSpanIn, removed: list[tuple[dt.datetime, dt.datetime]]) -> bool:
    if _too_short(s):
        return False
    if db.scalar(select(Activity.id).where(Activity.user_id == user.id, Activity.source == SOURCE,
                                           Activity.external_id == s.id)):
        return False
    if any(garmin_sync.same_time(s.start, s.end, lo, hi) for lo, hi in removed):
        return False
    return not garmin_sync.overlapping(db, user, s.start, s.end, garmin_sync.RECORDED)


def wanted(db: Session, user: User, sessions: list[HealthSpanIn]) -> list[str]:
    """Which of the recordings on the phone the app does not have yet, oldest first."""
    row = _connected(db, user)
    removed = garmin_sync.removed_spans(user)
    ids = [s.id for s in sorted(sessions, key=lambda s: s.start) if _is_new(db, user, s, removed)]
    _synced(row)
    db.commit()
    return ids


def _recording(s: HealthSessionIn, sport: str) -> FitFile:
    """The samples as one record per second, the shape every recording is summarised from. A value holds until the
    next one of its kind, up to HOLD_S; a second without any value is a pause."""
    start = s.start.astimezone(dt.UTC).replace(microsecond=0)
    seconds = int((s.end - s.start).total_seconds())
    records: list[dict[str, Any]] = [{} for _ in range(seconds)]
    for name, samples in (("heart_rate", s.hr), ("speed", s.speed), ("power", s.power)):
        points = sorted((int(at), value) for at, value in samples if 0 <= at < seconds and value >= 0)
        for i, (at, value) in enumerate(points):
            until = min(points[i + 1][0] if i + 1 < len(points) else seconds, at + HOLD_S)
            for sec in range(at, until):
                records[sec][name] = value
    return FitFile(records=[{**r, "timestamp": start + dt.timedelta(seconds=i)} for i, r in enumerate(records) if r],
                   sessions=[{"start_time": start, "total_timer_time": seconds, "total_distance": s.distanceM}],
                   sport=sport)


def import_session(db: Session, user: User, s: HealthSessionIn) -> dict[str, Any]:
    row = _connected(db, user)
    if not _is_new(db, user, s, garmin_sync.removed_spans(user)):
        return {"imported": False}
    sport, title = TYPES.get(s.type, OTHER)
    kind = garmin_sync.kind_for(sport)
    metrics = summarize(_recording(s, sport), hr_zones=garmin_sync.saved_hr_zones(user),
                        ftp=garmin_sync._latest_metric(db, user, "ftp"), max_hr=None)
    if s.elevationM:
        metrics["elevation_gain_m"] = round(s.elevationM)
    metrics["sport"] = sport
    metrics["device"] = APPS.get(s.app, "Health Connect")
    minutes = round((s.end - s.start).total_seconds() / 60)
    word = garmin_sync.sport_for(sport)
    planned = garmin_sync._match_session(db, user, kind, s.start, word, sport, minutes)
    # Phones also record what was no training (a walk to the shops): it must not tick off the planned run.
    if planned is not None and (minutes * 2 < planned.minutes or (word == "walk" and planned.sport != "walk")):
        planned = None
    if planned is not None:
        planned = garmin_sync.claim_session(db, user, kind, s.start, word, sport, metrics, minutes)
    act = Activity(user_id=user.id, kind=kind, title=(s.title.strip() or title)[:160], start=s.start, minutes=minutes,
                   distance_km=round(s.distanceM / 1000, 2) if s.distanceM else None, metrics=metrics, source=SOURCE,
                   external_id=s.id, matched_session_id=planned.id if planned else None)
    db.add(act)
    _synced(row)
    db.commit()
    return {"imported": True, "title": act.title, "minutes": act.minutes, "matched": planned.title if planned else ""}

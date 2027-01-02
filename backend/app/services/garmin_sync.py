"""Garmin import (read only): activities with their original recordings, VO2max, sleep, HRV, resting HR.

Raw data stays on the NAS volume (`GARMIN_DATA_DIR/<user id>/...`): the original activity file (ZIP with
the FIT) and Garmin's JSON as received, so summaries can be recomputed later. The database keeps one
activity row per Garmin activity with summary numbers only, plus daily metrics. Only summaries ever
reach the AI (see services/coach.py and ai/context.py).
"""

from __future__ import annotations

import datetime as dt
import json
import logging
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.integrations import fit as fitlib
from app.integrations import garmin_api
from app.integrations.workout_metrics import summarize
from app.models import Activity, Integration, Metric, PlannedSession, SetLog, User
from app.services import any_day, clock, heart_rate, sports

log = logging.getLogger(__name__)

PAGE = 50
MAX_ACTIVITIES_PER_RUN = 200  # the first import of a long history spreads over several runs
# A watch can reach Garmin Connect days after the workout (a trip, a bike computer that waits for the Wi-Fi at home). What
# the app has already is skipped, so looking back costs one list.
LOOK_BACK_DAYS = 14
DAILY_CHUNK_DAYS = 28  # Garmin rejects longer windows on some daily endpoints

ENDURANCE = {"running", "cycling", "swimming", "walking", "hiking", "rowing", "skiing", "elliptical",
             "trail_running", "road_biking", "mountain_biking", "gravel_cycling", "indoor_cycling",
             "virtual_ride", "treadmill_running", "lap_swimming", "open_water_swimming", "cross_country_skiing"}
STRENGTH = {"strength_training", "indoor_cardio", "hiit", "fitness_equipment"}
HEALTH = "health"  # Activity.source of a recording from Health Connect (services/health_connect.py)
RECORDED = ("garmin", "fit", HEALTH)
MOBILITY = {"yoga", "pilates", "breathwork", "stretching", "mobility"}


def make_client(key: str) -> garmin_api.GarminClient:
    """Replaced in tests."""
    return garmin_api.GarminClient(key)


def data_dir() -> Path:
    return Path(get_settings().garmin_data_dir)


def user_dir(user_id: int) -> Path:
    return data_dir() / str(user_id)


def _removed(user: User) -> set[str]:
    """Garmin ids of recordings the user deleted in the app: the import leaves them out."""
    try:
        return set(json.loads((user_dir(user.id) / "removed.json").read_text()))
    except (OSError, ValueError):
        return set()


def removed_spans(user: User) -> list[tuple[dt.datetime, dt.datetime]]:
    """When the recordings the user deleted took place: a copy of one in Health Connect stays away as well."""
    try:
        rows = json.loads((user_dir(user.id) / "removed-times.json").read_text())
        return [(dt.datetime.fromisoformat(lo), dt.datetime.fromisoformat(hi)) for lo, hi in rows]
    except (OSError, ValueError):
        return []


def end_of(act: Activity) -> dt.datetime:
    seconds = (act.metrics or {}).get("duration_s") or 0
    return act.start + dt.timedelta(seconds=max(seconds, act.minutes * 60))


def same_time(start: dt.datetime, end: dt.datetime, other_start: dt.datetime, other_end: dt.datetime) -> bool:
    """Two recordings of one workout: they share at least half of the shorter one."""
    shared = min(end, other_end) - max(start, other_start)
    return shared > dt.timedelta(0) and shared * 2 >= min(end - start, other_end - other_start)


def overlapping(db: Session, user: User, start: dt.datetime, end: dt.datetime, sources: tuple[str, ...]) -> list[Activity]:
    near = db.scalars(select(Activity).where(
        Activity.user_id == user.id, Activity.source.in_(sources), Activity.start < end,
        Activity.start > start - dt.timedelta(days=1)))
    return [a for a in near if same_time(start, end, a.start, end_of(a))]


def replace_health_copy(db: Session, user: User, start: dt.datetime, seconds: float) -> dict[str, Any]:
    """The recording from the device itself is better than the copy that came through Health Connect: the copy goes.
    Returns the coach's note on it and what the user corrected, to carry over. Its planned session is free to be matched again."""
    note: dict[str, Any] = {}
    for old in overlapping(db, user, start, start + dt.timedelta(seconds=seconds), (HEALTH,)):
        note.update({k: old.metrics[k] for k in ("coach", "coach_tried", "by_user", "stands_for", "share") if k in old.metrics})
        db.delete(old)
    db.flush()
    return note


def forget_recording(user: User, act: Activity) -> None:
    """A deleted recording: its saved files go too, and it is not imported again."""
    if act.source not in RECORDED or not act.external_id:
        return
    folder = user_dir(user.id)
    spans = [*removed_spans(user), (act.start, end_of(act))]
    _save(folder / "removed-times.json", json.dumps([[lo.isoformat(), hi.isoformat()] for lo, hi in spans]).encode())
    if act.source == HEALTH:
        return
    if act.source == "garmin":
        _save(folder / "removed.json", json.dumps(sorted(_removed(user) | {act.external_id})).encode())
        files = [folder / "activities" / f"{act.external_id}.{ext}" for ext in ("json", "zip")]
    else:
        files = [folder / "uploads" / f"{act.external_id}.fit"]
    for path in files:
        path.unlink(missing_ok=True)


def integration(db: Session, user: User) -> Integration:
    row = db.scalar(select(Integration).where(Integration.user_id == user.id, Integration.kind == "garmin"))
    if row is None:
        row = Integration(user_id=user.id, kind="garmin", status="off", detail="", data={})
        db.add(row)
        db.flush()
    return row


def _set(row: Integration, **data: Any) -> None:
    row.data = {**(row.data or {}), **data}  # new dict so SQLAlchemy sees the JSONB change


def kind_for(type_key: str) -> str:
    key = (type_key or "").lower()
    if key in STRENGTH:
        return "strength"
    if key in MOBILITY:
        return "mobility"
    if key in ENDURANCE or any(w in key for w in ("run", "cycl", "bik", "ride", "swim", "ski", "row", "walk", "hik")):
        return "endurance"
    return "other"


def sport_for(type_key: str) -> str:
    """The plan's sport word (run, ride, swim, row, walk, hike, ski) for a Garmin or FIT sport, else ''."""
    key = (type_key or "").lower()
    for word, sport in (("skip", ""), ("run", "run"), ("cycl", "ride"), ("bike", "ride"), ("biking", "ride"), ("ride", "ride"),
                        ("swim", "swim"), ("row", "row"), ("walk", "walk"), ("hik", "hike"), ("ski", "ski")):
        if word in key:
            return sport
    return ""


def _num(v: Any) -> float | None:
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def _start(item: dict[str, Any]) -> dt.datetime | None:
    raw = item.get("startTimeGMT")
    if isinstance(raw, str):
        try:
            return dt.datetime.fromisoformat(raw.replace(" ", "T")).replace(tzinfo=dt.UTC)
        except ValueError:
            pass
    ts = _num(item.get("beginTimestamp"))
    return dt.datetime.fromtimestamp(ts / 1000, dt.UTC) if ts else None


def summary_from_json(item: dict[str, Any]) -> dict[str, Any]:
    """Summary numbers Garmin already computed (used when the FIT file is missing or lacks them)."""
    pick = {"avg_hr": "averageHR", "max_hr": "maxHR", "avg_power": "avgPower", "max_power": "maxPower",
            "normalized_power": "normPower", "elevation_gain_m": "elevationGain", "calories": "calories",
            "training_load": "activityTrainingLoad", "aerobic_te": "aerobicTrainingEffect",
            "anaerobic_te": "anaerobicTrainingEffect", "vo2max": "vO2MaxValue"}
    out: dict[str, Any] = {}
    for k, src in pick.items():
        v = _num(item.get(src))
        if v is not None:
            out[k] = round(v) if k in ("avg_hr", "max_hr", "avg_power", "max_power", "normalized_power",
                                       "elevation_gain_m", "calories") else round(v, 1)
    zones = {f"z{i}": round(_num(item.get(f"hrTimeInZone_{i}")) / 60, 1)
             for i in range(1, 6) if _num(item.get(f"hrTimeInZone_{i}")) is not None}
    if zones:
        out["hr_zone_minutes"] = zones
    secs = _num(item.get("movingDuration")) or _num(item.get("duration"))
    if secs:
        out["duration_s"] = round(secs)
    return out


def hr_zone_floors(zones_json: Any) -> list[int] | None:
    """Floors of zones 1-5 in bpm from Garmin's heart-rate zone settings (default sport if several)."""
    items = zones_json if isinstance(zones_json, list) else [zones_json] if isinstance(zones_json, dict) else []
    items = [z for z in items if isinstance(z, dict)]
    pick = next((z for z in items if str(z.get("sport", "")).upper() == "DEFAULT"), items[0] if items else None)
    if not pick:
        return None
    floors = [_num(pick.get(f"zone{i}Floor")) for i in range(1, 6)]
    return [int(f) for f in floors] if all(floors) else None


def saved_hr_zones(user: User) -> list[int] | None:
    """The zone floors recordings are measured against: Garmin's, else from the max heart rate the user knows."""
    return garmin_hr_zones(user) or heart_rate.known(user)


def garmin_hr_zones(user: User) -> list[int] | None:
    """The heart-rate zone floors from the last Garmin import, if any."""
    try:
        floors = json.loads((user_dir(user.id) / "hr-zones.json").read_text())
    except (OSError, ValueError):
        return None
    return [int(f) for f in floors] if isinstance(floors, list) and len(floors) == 5 else None


def recompute_recordings(db: Session, user: User, limit: int = 50) -> int:
    """Add the curve (and today's numbers) to recordings imported before the app kept one, from the original
    file on the volume. Each recording is tried once (`curve_checked`). Returns how many were updated."""
    hr_zones, ftp = saved_hr_zones(user), _latest_metric(db, user, "ftp")
    done = 0
    for act in db.scalars(select(Activity).where(Activity.user_id == user.id, Activity.source.in_(("garmin", "fit")))
                          .order_by(Activity.start.desc())):
        m = act.metrics or {}
        if "curve" in m or m.get("curve_checked") or m.get("recording") == "missing" or m.get("by_user"):
            continue
        if done >= limit:
            break
        folder = user_dir(user.id)
        path = folder / "activities" / f"{act.external_id}.zip" if act.source == "garmin" else \
            folder / "uploads" / f"{act.external_id}.fit"
        new = dict(m, curve_checked=True)
        try:
            fit = fitlib.decode_zip(path.read_bytes()) if act.source == "garmin" else fitlib.decode(path.read_bytes())
            fresh = summarize(fit, hr_zones=m.get("hr_zone_floors") or hr_zones, ftp=ftp, max_hr=None)
            new.update({k: v for k, v in fresh.items() if k not in ("duration_s", "distance_km")})
        except (OSError, fitlib.FitError) as exc:
            log.info("No curve for activity %s: %s", act.id, exc)
        act.metrics = new
        done += 1
    db.commit()
    return done


def _latest_metric(db: Session, user: User, metric: str) -> float | None:
    m = db.scalar(select(Metric).where(Metric.user_id == user.id, Metric.metric == metric)
                  .order_by(Metric.measured_on.desc(), Metric.id.desc()).limit(1))
    return m.value if m else None


def put_metric(db: Session, user: User, metric: str, value: float, day: dt.date) -> None:
    row = db.scalar(select(Metric).where(Metric.user_id == user.id, Metric.metric == metric,
                                         Metric.measured_on == day, Metric.source == "garmin"))
    if row is None:
        db.add(Metric(user_id=user.id, metric=metric, value=value, measured_on=day, source="garmin"))
    else:
        row.value = value


def _save(path: Path, content: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".part")
    tmp.write_bytes(content)
    tmp.replace(path)


def _match_session(db: Session, user: User, kind: str, start: dt.datetime, sport: str = "", said: str = "",
                   minutes: float = 0) -> PlannedSession | None:
    """The planned session of that day and kind this recording belongs to. A session that so far only has an
    entry made in the app (logged sets, or "done" by hand) still takes the recording. A session of the same
    sport comes first; a run on a day with only a ride planned still takes the ride (done as another sport). What the
    user logged on top of the plan takes only a recording of its own sport (`said`: the sport as the device names it).
    When the day has none of that sport, one still open on another day of the week takes it (`open_in_week`). Without
    fixed days only that counts: what stands on today is not planned for today."""
    day = clock.local(start).date()
    free = []
    for s in db.scalars(select(PlannedSession).where(
            PlannedSession.user_id == user.id, PlannedSession.date == day).order_by(PlannedSession.id)):
        fits = _same_sport(s, kind, said or sport) if s.content.get("logged") else s.kind == kind
        if not fits:
            continue
        sources = list(db.scalars(select(Activity.source).where(Activity.user_id == user.id,
                                                                Activity.matched_session_id == s.id)))
        if all(src == "manual" for src in sources):
            free.append(s)
    if any_day.on(user) and kind != "strength":
        free = [s for s in free if s.status != "planned"]
    same = [s for s in free if s.content.get("logged") or sport and s.sport == sport]
    if not same and (other := open_in_week(db, user, kind, day, sport, minutes)):
        return other
    return (same or free or [None])[0]


def open_in_week(db: Session, user: User, kind: str, day: dt.date, sport: str, minutes: float) -> PlannedSession | None:
    """The open session of that week that something done on `day` was: an endurance one of the same sport, the closest
    in length and at most twice as long (a ride to work is not the long ride). Without fixed days also stretching."""
    if kind != "endurance" and not (kind == "mobility" and any_day.on(user)):
        return None
    monday = clock.monday(day)
    rows = [s for s in db.scalars(select(PlannedSession).where(
        PlannedSession.user_id == user.id, PlannedSession.kind == kind, PlannedSession.status == "planned",
        PlannedSession.date >= monday, PlannedSession.date < monday + dt.timedelta(days=7)))
        if (kind == "mobility" or sport and s.sport == sport) and minutes * 2 >= (s.minutes or 0)
        and not db.scalar(select(Activity.id).where(Activity.matched_session_id == s.id).limit(1))
        and not db.scalar(select(SetLog.id).where(SetLog.session_id == s.id).limit(1))]
    return min(rows, key=lambda s: (abs((s.minutes or 0) - minutes), abs((s.date - day).days), s.id), default=None)


def _same_sport(s: PlannedSession, kind: str, said: str) -> bool:
    if s.kind in ("strength", "mobility"):
        return s.kind == kind
    if s.sport.startswith(sports.OWN):  # no watch knows it by name: a recording that names no other sport is it
        return kind == s.kind and sports.find(said) is None
    return sports.alike(sports.known(s.sport, s.title), sports.find(said))


def claim_session(db: Session, user: User, kind: str, start: dt.datetime, sport: str = "", said: str = "",
                  metrics: dict[str, Any] | None = None, minutes: float = 0) -> PlannedSession | None:
    """Match a recording to its planned session. The recording is the proof: the session is done, and a
    "done by hand" entry for it is replaced, and so is the same sport typed in for that day (activities.log).
    `metrics` of the recording note which entry in Health Connect it stands for now (health_export.stand_in)."""
    from app.services import health_export, training  # late: they import this module

    def replace(old: Activity, planned_sport: str) -> None:
        if metrics is not None and old.metrics.get("phone_intervals"):
            metrics["phone_intervals"] = old.metrics["phone_intervals"]
        if metrics is not None and "stands_for" not in metrics:
            metrics.update(health_export.stand_in(db, user, old, planned_sport))
        db.delete(old)
    day = clock.local(start).date()
    for typed in db.scalars(select(Activity).where(
            Activity.user_id == user.id, Activity.source == "manual", Activity.matched_session_id.is_(None), Activity.kind == kind,
            Activity.start >= clock.at(day, 0), Activity.start < clock.at(day + dt.timedelta(days=1), 0))):
        if typed.metrics.get("by_hand") and typed.metrics.get("sport", "") == sport:
            replace(typed, "")
    session = _match_session(db, user, kind, start, sport, said, minutes)
    if session is not None:
        for old in db.scalars(select(Activity).where(Activity.user_id == user.id, Activity.source == "manual",
                                                     Activity.matched_session_id == session.id)):
            if old.metrics.get("by_hand"):
                replace(old, session.sport)
        if session.status == "planned" and kind != "strength":  # gym sessions are finished in the app, with their sets
            training.done_on(db, session, day)
    return session


def import_activity(db: Session, user: User, client: garmin_api.GarminClient, item: dict[str, Any],
                    *, hr_zones: list[int] | None, ftp: float | None) -> Activity | None:
    from app.services import edit_done  # late: it imports this module

    gid = item.get("activityId")
    start = _start(item)
    if gid is None or start is None:
        return None
    gid = str(gid)
    if gid in _removed(user):
        return None
    if db.scalar(select(Activity.id).where(Activity.user_id == user.id, Activity.source == "garmin",
                                           Activity.external_id == gid)):
        return None
    folder = user_dir(user.id) / "activities"
    _save(folder / f"{gid}.json", json.dumps(item).encode())

    metrics = summary_from_json(item)
    try:
        original = client.download_activity(gid)
        _save(folder / f"{gid}.zip", original)
        fit = fitlib.decode_zip(original)
        metrics.update(summarize(fit, hr_zones=hr_zones, ftp=ftp, max_hr=None))
    except garmin_api.GarminAuthError:
        raise
    except (garmin_api.GarminError, fitlib.FitError) as exc:  # keep the JSON summary, note the gap
        log.warning("Garmin activity %s: no recording (%s)", gid, exc)
        metrics["recording"] = "missing"

    type_key = (item.get("activityType") or {}).get("typeKey", "") if isinstance(item.get("activityType"), dict) else ""
    kind = kind_for(type_key)
    if item.get("deviceName"):
        metrics["device"] = f"Garmin {item['deviceName']}"
    metrics["sport"] = type_key
    dist = _num(item.get("distance"))
    secs = metrics.get("duration_s") or _num(item.get("duration")) or 0
    metrics.update(replace_health_copy(db, user, start, secs))
    session = claim_session(db, user, kind, start, sport_for(type_key), type_key, metrics, secs / 60)
    act = Activity(user_id=user.id, kind=kind, title=(item.get("activityName") or type_key.replace("_", " ").title()
                                                     or "Activity")[:160],
                   start=start, minutes=round(secs / 60), distance_km=round(dist / 1000, 2) if dist else None,
                   metrics=metrics, source="garmin", external_id=gid,
                   matched_session_id=session.id if session else None)
    db.add(act)
    db.flush()
    edit_done.carry_over(db, user, act)
    return act


def _daily_values(payload: Any, keys: tuple[str, ...]) -> list[dict[str, Any]]:
    """Garmin daily endpoints answer a list, or an object with a list inside. Return the dicts."""
    if isinstance(payload, list):
        return [p for p in payload if isinstance(p, dict)]
    if isinstance(payload, dict):
        for k in keys:
            if isinstance(payload.get(k), list):
                return [p for p in payload[k] if isinstance(p, dict)]
        return [payload]
    return []


def _day(item: dict[str, Any]) -> dt.date | None:
    for k in ("calendarDate", "date", "dailySleepDTO"):
        v = item.get(k)
        if isinstance(v, dict):
            v = v.get("calendarDate")
        if isinstance(v, str):
            try:
                return dt.date.fromisoformat(v[:10])
            except ValueError:
                continue
    return None


def _deep(item: Any, *path: str) -> Any:
    for p in path:
        item = item.get(p) if isinstance(item, dict) else None
    return item


def import_daily(db: Session, user: User, client: garmin_api.GarminClient, start: dt.date, end: dt.date) -> int:
    """VO2max, sleep, HRV and resting HR per day, in 28-day chunks. Returns metrics written."""
    folder = user_dir(user.id) / "daily"
    written = 0
    lo = start
    while lo <= end:
        hi = min(lo + dt.timedelta(days=DAILY_CHUNK_DAYS - 1), end)
        calls = {
            "vo2max": (client.vo2max, ("data", "vo2MaxList")),
            "sleep": (client.sleep_summaries, ("data", "dailySleepSummaries", "sleepSummaries")),
            "hrv": (client.hrv_summaries, ("hrvSummaries", "data")),
            "summary": (client.daily_summaries, ("data",)),
        }
        for name, (call, keys) in calls.items():
            try:
                payload = call(lo, hi)
            except garmin_api.GarminAuthError:
                raise
            except garmin_api.GarminError as exc:
                log.warning("Garmin %s %s..%s: %s", name, lo, hi, exc)
                continue
            _save(folder / f"{name}-{lo}-{hi}.json", json.dumps(payload).encode())
            for item in _daily_values(payload, keys):
                day = _day(item)
                if day is None:
                    continue
                values: dict[str, Any] = {}
                if name == "vo2max":
                    values["vo2max"] = _num(_deep(item, "generic", "vo2MaxPreciseValue")) or _num(
                        _deep(item, "generic", "vo2MaxValue")) or _num(item.get("vo2MaxPreciseValue")) or _num(
                        item.get("vo2MaxValue"))
                    values["vo2max_cycling"] = _num(_deep(item, "cycling", "vo2MaxPreciseValue")) or _num(
                        _deep(item, "cycling", "vo2MaxValue"))
                elif name == "sleep":
                    secs = _num(item.get("sleepTimeSeconds")) or _num(_deep(item, "dailySleepDTO", "sleepTimeSeconds"))
                    values["sleep_hours"] = round(secs / 3600, 2) if secs else None
                    values["sleep_score"] = _num(_deep(item, "sleepScores", "overall", "value")) or _num(
                        _deep(item, "dailySleepDTO", "sleepScores", "overall", "value"))
                elif name == "hrv":
                    values["hrv"] = _num(item.get("lastNightAvg"))
                else:
                    values["resting_hr"] = _num(item.get("restingHeartRate"))
                for metric, value in values.items():
                    if value:
                        put_metric(db, user, metric, round(value, 2), day)
                        written += 1
        lo = hi + dt.timedelta(days=1)
    return written


def sync(db: Session, user: User, client: garmin_api.GarminClient | None = None) -> dict[str, Any]:
    """One import run for one user. Commits. Returns {"activities": n, "metrics": n} or raises."""
    settings = get_settings()
    row = integration(db, user)
    if client is None:
        key = garmin_api.read_key(data_dir(), user.id)
        if not key:
            raise garmin_api.GarminAuthError("No Garmin API key saved")
        client = make_client(key)
    today = clock.today()
    last = row.data.get("synced_until")
    since = (dt.date.fromisoformat(last) - dt.timedelta(days=LOOK_BACK_DAYS) if last
             else today - dt.timedelta(days=settings.garmin_history_days))
    try:
        hr_zones = hr_zone_floors(client.heart_rate_zones())
    except garmin_api.GarminAuthError:
        raise
    except garmin_api.GarminError:
        hr_zones = None
    if hr_zones:  # kept for FIT uploads and recomputing old recordings
        _save(user_dir(user.id) / "hr-zones.json", json.dumps(hr_zones).encode())
    else:
        hr_zones = saved_hr_zones(user)
    ftp = _latest_metric(db, user, "ftp")

    new, start, oldest_new = 0, 0, None
    while new < MAX_ACTIVITIES_PER_RUN:
        items = client.search_activities(since, today, start=start, limit=PAGE)
        for item in reversed(items):  # oldest first: each takes its own planned session, not that of an earlier day
            act = import_activity(db, user, client, item, hr_zones=hr_zones, ftp=ftp)
            if act is not None:
                new += 1
                oldest_new = act.start if oldest_new is None else min(oldest_new, act.start)
                db.commit()  # each activity on its own: a later failure keeps what is already in
            if new >= MAX_ACTIVITIES_PER_RUN:
                break
        if len(items) < PAGE:
            break
        start += PAGE
    capped = new >= MAX_ACTIVITIES_PER_RUN
    written = import_daily(db, user, client, since, today)

    row.status = "connected"
    when = clock.now()
    row.detail = f"Last import {when.astimezone(clock.tz()).strftime('%d %b %H:%M')}" + (
        " · more to come" if capped else "")
    # Garmin lists newest first: a capped run re-reads the window next time, the duplicates are skipped.
    _set(row, synced_until=(since.isoformat() if capped else today.isoformat()), last_sync=when.isoformat(),
         last_error="")
    db.commit()
    return {"activities": new, "metrics": written}


def record_error(db: Session, user: User, exc: Exception) -> None:
    db.rollback()
    row = integration(db, user)
    row.status = "error"
    row.detail = ("Garmin refused the API key. Create a new one in Garmin Connect and paste it here."
                  if isinstance(exc, garmin_api.GarminAuthError) else f"Import failed: {exc}")[:300]
    _set(row, last_error=str(exc)[:300], last_error_at=clock.now().isoformat())
    db.commit()

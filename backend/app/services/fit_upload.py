"""A recording uploaded by hand (a .fit file from any watch or bike computer, or a ZIP with one in it).

Handled like a Garmin import: the original stays on the data volume, the database gets summary numbers only,
and GPS positions are never decoded.
"""
import datetime as dt
import hashlib
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.integrations import fit as fitlib
from app.integrations.workout_metrics import summarize
from app.models import Activity, User
from app.services import clock, edit_done, garmin_sync
from app.services.training import Conflict

MAX_BYTES = 25 * 1024 * 1024
TITLES = {"running": "Run", "cycling": "Ride", "swimming": "Swim", "walking": "Walk", "hiking": "Hike",
          "fitness_equipment": "Gym", "training": "Training"}


def import_file(db: Session, user: User, data: bytes) -> dict[str, Any]:
    if not data:
        raise Conflict("The file is empty.")
    if len(data) > MAX_BYTES:
        raise Conflict("The file is larger than 25 MB.")
    try:
        raw = fitlib.unzip(data)  # the recording itself: the same ride is recognised whatever it was wrapped in
        fit = fitlib.decode(raw)
    except fitlib.FitError as exc:
        raise Conflict("This is not a readable FIT file (the original recording from a watch or bike computer).") from exc
    session = fit.sessions[0] if fit.sessions else {}
    start = session.get("start_time") or next((r["timestamp"] for r in fit.records if r.get("timestamp")), None)
    if not isinstance(start, dt.datetime) or (not fit.records and not session):
        raise Conflict("The file holds no workout (no start time and no recorded data).")
    digest = hashlib.sha256(raw).hexdigest()[:40]
    if db.scalar(select(Activity.id).where(Activity.user_id == user.id, Activity.source == "fit",
                                           Activity.external_id == digest)):
        raise Conflict("This file was already uploaded.")
    near = db.scalar(select(Activity.source).where(
        Activity.user_id == user.id, Activity.source.in_(("garmin", "fit")),
        Activity.start >= start - dt.timedelta(minutes=3), Activity.start <= start + dt.timedelta(minutes=3)))
    if near:
        raise Conflict("This workout is already in the app from the Garmin import." if near == "garmin"
                       else "This workout was already uploaded.")

    metrics = summarize(fit, hr_zones=garmin_sync.saved_hr_zones(user), ftp=garmin_sync._latest_metric(db, user, "ftp"), max_hr=None)
    sport = str(fit.sport or "generic")
    kind = garmin_sync.kind_for(sport)
    metrics["sport"] = sport
    metrics["device"] = "File upload"
    garmin_sync._save(garmin_sync.user_dir(user.id) / "uploads" / f"{digest}.fit", raw)
    seconds = metrics.get("duration_s") or 0
    metrics.update(garmin_sync.replace_health_copy(db, user, start, seconds))
    planned = garmin_sync.claim_session(db, user, kind, start, garmin_sync.sport_for(sport), sport, metrics, seconds / 60)
    act = Activity(user_id=user.id, kind=kind, title=planned.title if planned else TITLES.get(sport, "Workout"),
                   start=start, minutes=round(seconds / 60), distance_km=metrics.get("distance_km"),
                   metrics=metrics, source="fit", external_id=digest, matched_session_id=planned.id if planned else None)
    db.add(act)
    db.flush()
    edit_done.carry_over(db, user, act)
    db.commit()
    day = clock.local(start).date()
    return {"ok": True, "title": act.title, "minutes": act.minutes, "date": day.isoformat(),
            "matched": planned.title if planned else "",
            "message": f"Imported: {act.title}, {act.minutes} min" + (f", matched to {planned.title}." if planned else ".")}

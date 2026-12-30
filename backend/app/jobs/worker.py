"""Background worker, every GARMIN_SYNC_MINUTES: imports Garmin data for every connected user, and has the
coach plan the week for users whose week has no plan yet (this week; next week from Sunday afternoon). Once a night it
writes a backup (services/backup.py).

Run with `python -m app.jobs.worker` (the `worker` service in docker-compose.yml). `--once` runs one pass.
`--check` tests each saved Garmin key against Garmin (read only, saves nothing) and prints what answered:
`docker exec <worker container> python -m app.jobs.worker --check`.
"""

from __future__ import annotations

import argparse
import datetime as dt
import logging
import time
from pathlib import Path

from sqlalchemy import inspect, select, text

from app.config import get_settings
from app.db import SessionLocal, get_engine
from app.integrations import garmin_api
from app.models import Integration, User
from app.services import backup, coach_ai, garmin_sync, importance, muscle_check, planning

log = logging.getLogger("worker")


def run_once() -> None:
    try:
        if made := backup.nightly():  # first: what comes after changes things
            log.info("Backup written: %s", made.name)
    except Exception as exc:  # Settings › Backup says so; the next pass tries again
        log.warning("Backup failed: %s", exc)
    with SessionLocal() as db:
        users = list(db.scalars(select(User).join(Integration, Integration.user_id == User.id).where(
            Integration.kind == "garmin", Integration.status.in_(("connected", "error")))))
        for user in users:
            if not garmin_api.read_key(garmin_sync.data_dir(), user.id):
                continue
            try:
                result = garmin_sync.sync(db, user)
                log.info("Garmin import for user %s: %s", user.id, result)
            except Exception as exc:  # one user's failure never stops the others
                log.warning("Garmin import for user %s failed: %s", user.id, exc)
                garmin_sync.record_error(db, user, exc)
        for user in list(db.scalars(select(User).order_by(User.id))):
            try:
                week = planning.auto_plan(db, user)
                if week:
                    log.info("Planned the week of %s for user %s", week, user.id)
            except Exception as exc:  # planning problems are shown in the app; the worker carries on
                db.rollback()
                log.warning("Planning for user %s failed: %s", user.id, exc)
            try:
                if garmin_sync.recompute_recordings(db, user):  # recordings imported before the app kept a curve
                    log.info("Added curves to older recordings for user %s", user.id)
            except Exception as exc:  # noqa: BLE001
                db.rollback()
                log.warning("Recomputing recordings for user %s failed: %s", user.id, exc)
            if coach_ai.workout_notes(db, user):
                log.info("Wrote workout notes for user %s", user.id)
            if coach_ai.weekly_review(db, user):  # Progress › Coach's weekly check, once a week
                log.info("Wrote the weekly check for user %s", user.id)
            if muscle_check.check_program(db, user):  # the program's exercises nobody checked yet
                log.info("Checked exercise muscles for user %s", user.id)
            if importance.rate_planned(db, user):  # what stays when time is short: new exercises, or new goals
                log.info("Rated the planned exercises of user %s", user.id)


def check() -> None:
    """Try every Garmin call the import uses, per connected user, and print the outcome. Saves nothing."""
    today = dt.date.today()
    week = today - dt.timedelta(days=6)
    with SessionLocal() as db:
        users = list(db.scalars(select(User).join(Integration, Integration.user_id == User.id).where(
            Integration.kind == "garmin")))
    if not users:
        print("No user has Garmin set up. Paste a key in Settings > Connections > Garmin first.")
    for user in users:
        key = garmin_api.read_key(garmin_sync.data_dir(), user.id)
        print(f"User {user.id} ({user.username}):")
        if not key:
            print("  no key saved on the garmin-data volume")
            continue
        client = garmin_sync.make_client(key)
        calls = [
            ("token exchange", lambda: client.token() and "ok"),
            ("activities, last 7 days", lambda: f"{len(client.search_activities(week, today))} found"),
            ("heart rate zones", lambda: "ok" if client.heart_rate_zones() is not None else "empty"),
            ("VO2max", lambda: _size(client.vo2max(week, today))),
            ("sleep", lambda: _size(client.sleep_summaries(week, today))),
            ("HRV", lambda: _size(client.hrv_summaries(week, today))),
            ("daily summaries", lambda: _size(client.daily_summaries(week, today))),
        ]
        for name, call in calls:
            try:
                print(f"  {name}: {call()}")
            except garmin_api.GarminError as exc:
                print(f"  {name}: FAILED, {exc}")
                if isinstance(exc, garmin_api.GarminAuthError) or name == "token exchange":
                    break


def _size(payload) -> str:
    if payload is None:
        return "empty answer"
    if isinstance(payload, list):
        return f"{len(payload)} entries"
    if isinstance(payload, dict):
        return "object with " + ", ".join(sorted(payload)[:6])
    return type(payload).__name__


def _head() -> str | None:
    """The newest migration this code has, or None when the migration files are not next to it."""
    try:
        from alembic.config import Config
        from alembic.script import ScriptDirectory
        root = Path(__file__).resolve().parents[2]
        cfg = Config(str(root / "alembic.ini"))
        cfg.set_main_option("script_location", str(root / "migrations"))
        return ScriptDirectory.from_config(cfg).get_current_head()
    except Exception:
        return None


def wait_for_schema(tries: int = 60, pause: float = 2.0) -> None:
    """The api container creates and updates the tables when it starts. Wait until the database is at this
    code's migration (after an update the worker would otherwise run a pass against the old tables)."""
    head = _head()
    for _ in range(tries):
        try:
            with get_engine().connect() as conn:
                if head is None:
                    ready = inspect(conn).has_table("integrations")
                else:
                    ready = conn.execute(text("select version_num from alembic_version")).scalar() == head
            if ready:
                return
        except Exception:  # database not reachable yet, or no tables at all
            pass
        time.sleep(pause)
    log.warning("The database is still not at this version's tables; carrying on anyway.")


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--check", action="store_true", help="test the saved Garmin keys, save nothing")
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
    logging.getLogger("alembic").setLevel(logging.WARNING)  # only read for the newest migration
    if args.check:
        check()
        return
    interval = max(5, get_settings().garmin_sync_minutes) * 60
    wait_for_schema()
    while True:
        try:
            run_once()
        except Exception:
            log.exception("Worker pass failed")
        if args.once:
            return
        time.sleep(interval)


if __name__ == "__main__":
    main()

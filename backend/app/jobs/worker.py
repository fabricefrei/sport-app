"""Background worker: imports Garmin data for every connected user every GARMIN_SYNC_MINUTES.

Run with `python -m app.jobs.worker` (the `worker` service in docker-compose.yml). `--once` runs one pass.
"""

from __future__ import annotations

import argparse
import logging
import time

from sqlalchemy import select

from app.config import get_settings
from app.db import SessionLocal
from app.integrations import garmin_api
from app.models import Integration, User
from app.services import garmin_sync

log = logging.getLogger("worker")


def run_once() -> None:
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


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--once", action="store_true")
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
    interval = max(5, get_settings().garmin_sync_minutes) * 60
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

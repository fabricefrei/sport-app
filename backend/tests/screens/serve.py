"""The app for the check of the screens (check.mjs starts it): a throwaway database, the users it is told to make
(`name` with the test week, `name:empty` without anything), and it is always the Saturday of the current week, 12:00, so the check says the same on every weekday.

Prints one line of JSON once it answers, and stops when its input is closed. By hand, from backend/:
  .venv/bin/python -m tests.screens.serve alex newcomer:empty"""
import datetime as dt
import json
import logging
import os
import subprocess
import sys
import tempfile
import threading

from tests.testbed import BACKEND, free_port, stamp_by_app_clock, throwaway_database

PASSWORD = "only-for-the-test"


def main() -> None:
    with throwaway_database() as url, tempfile.TemporaryDirectory(prefix="sportapp-files-") as files:
        # No key and no saved Garmin folder: nothing in this check may reach out.
        os.environ.update(DATABASE_URL=url, POSTGRES_HOST="", ANTHROPIC_API_KEY="", OPENAI_COMPATIBLE_API_KEY="",
                          SERVE_FRONTEND_DIR=str(BACKEND.parent / "frontend"), GARMIN_DATA_DIR=files)
        subprocess.run([sys.executable, "-m", "alembic", "upgrade", "head"], cwd=BACKEND, check=True, stdout=sys.stderr)
        _serve()


def _serve() -> None:
    import uvicorn

    from app import cli
    from app.main import create_app
    from app.services import backup, clock
    from tests.fixtures import training_week

    real = clock.now
    ahead = clock.at(clock.monday(real().date()) + dt.timedelta(days=5), 12) - real()
    clock.now = lambda: real() + ahead
    stamp_by_app_clock()
    backup.is_admin = lambda db, user: True  # each group has a user of its own, and Settings › Backup is for the first one

    os.environ.pop("APP_USER", None)
    log, sys.stdout = sys.stdout, sys.stderr  # what the commands say does not belong to the answer
    cli.main(["bootstrap"])
    for user in sys.argv[1:]:
        name, _, empty = user.partition(":")
        cli.main(["create-user", name, "--name", "Alex", "--password", PASSWORD])
        if not empty:
            training_week.main([name])

    port = free_port()
    server = uvicorn.Server(uvicorn.Config(create_app(), host="127.0.0.1", port=port, log_level=logging.WARNING))
    running = threading.Thread(target=server.run)
    running.start()
    while not server.started and running.is_alive():
        running.join(0.05)
    print(json.dumps({"url": f"http://127.0.0.1:{port}", "password": PASSWORD, "aheadMs": round(ahead.total_seconds() * 1000)}),
          file=log, flush=True)
    sys.stdin.read()
    server.should_exit = True
    running.join()


if __name__ == "__main__":
    main()

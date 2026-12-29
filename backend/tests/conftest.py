"""Test database: DATABASE_URL if set, else a throwaway PostgreSQL 16 from local binaries."""
import os
import pwd
import shutil
import socket
import subprocess
import tempfile
from pathlib import Path

import pytest

PG_BIN = Path(os.environ.get("PG_BIN", "/usr/lib/postgresql/16/bin"))
BACKEND = Path(__file__).resolve().parents[1]


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _run(cmd: list[str], as_user: str | None) -> None:
    if as_user:
        cmd = ["runuser", "-u", as_user, "--", *cmd]
    subprocess.run(cmd, check=True, capture_output=True, text=True)


@pytest.fixture(scope="session")
def database_url():
    if url := os.environ.get("DATABASE_URL"):
        yield url
        return
    as_user = "postgres" if os.geteuid() == 0 else None  # postgres refuses to run as root
    tmp = Path(tempfile.mkdtemp(prefix="sportapp-pg-"))
    if as_user:
        os.chown(tmp, pwd.getpwnam(as_user).pw_uid, pwd.getpwnam(as_user).pw_gid)
    data, port = tmp / "data", _free_port()
    _run([str(PG_BIN / "initdb"), "-D", str(data), "-A", "trust", "-U", "sport", "-E", "UTF8", "--locale=C.UTF-8"], as_user)
    _run([str(PG_BIN / "pg_ctl"), "-D", str(data), "-w", "-l", str(tmp / "log"),
          "-o", f"-p {port} -k {tmp} -c listen_addresses=127.0.0.1 -c fsync=off", "start"], as_user)
    try:
        _run([str(PG_BIN / "createdb"), "-h", "127.0.0.1", "-p", str(port), "-U", "sport", "sport_test"], as_user)
        yield f"postgresql+psycopg://sport@127.0.0.1:{port}/sport_test"
    finally:
        subprocess.run(["runuser", "-u", as_user, "--"] * bool(as_user)
                       + [str(PG_BIN / "pg_ctl"), "-D", str(data), "-m", "immediate", "stop"],
                       capture_output=True)
        shutil.rmtree(tmp, ignore_errors=True)


@pytest.fixture(scope="session")
def migrated(database_url):
    os.environ["DATABASE_URL"] = database_url
    from app.config import get_settings
    get_settings.cache_clear()
    subprocess.run([str(BACKEND / ".venv/bin/alembic"), "upgrade", "head"], cwd=BACKEND,
                   check=True, env={**os.environ, "DATABASE_URL": database_url})
    return database_url


@pytest.fixture(scope="session", autouse=True)
def _one_clock():
    """Rows are stamped by the app's clock (services/clock.py), not by the database's: a test that sets the clock would
    otherwise compare two times that have nothing to do with each other and pass on some weekdays only."""
    from sqlalchemy import ColumnDefault

    from app.models import Base
    from app.services import clock
    for table in Base.metadata.tables.values():
        for c in table.columns:
            if c.name in ("created_at", "updated_at") and c.server_default is not None:
                ColumnDefault(lambda: clock.now())._set_parent_with_dispatch(c)
                if c.onupdate is not None:
                    ColumnDefault(lambda: clock.now(), for_update=True)._set_parent_with_dispatch(c)


@pytest.fixture
def client(migrated):
    from fastapi.testclient import TestClient
    from sqlalchemy import text

    from app.db import get_engine
    from app.main import create_app

    with get_engine().begin() as conn:
        conn.execute(text("truncate users cascade"))
    with TestClient(create_app()) as c:
        yield c


@pytest.fixture
def make_user(migrated):
    from app.cli import main

    def _make(username="alex", password="secret-pw", name="Alex"):
        assert main(["create-user", username, "--name", name, "--password", password]) == 0
        return username, password

    return _make


@pytest.fixture(autouse=True)
def _no_muscle_check(request, monkeypatch):
    """The coach's muscle check after a program is its own AI call; tests that script the provider call by call
    leave it out. Tests marked `muscle_check` keep it (tests/test_muscle_lists.py)."""
    if "muscle_check" in request.keywords:
        from app.services import muscle_check
        muscle_check._last_try.clear()
        return
    monkeypatch.setattr("app.services.muscle_check.check_program", lambda db, user: 0)


@pytest.fixture(autouse=True)
def _no_importance(request, monkeypatch):
    """Same for the coach's rating of what stays when time is short: off unless a test is marked `importance`
    (tests/test_importance.py)."""
    if "importance" in request.keywords:
        from app.services import importance
        importance._last_try.clear()
        return
    monkeypatch.setattr("app.services.importance.rate_planned", lambda db, user: 0)

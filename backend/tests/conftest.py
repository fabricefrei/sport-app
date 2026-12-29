"""Test database: DATABASE_URL if set, else a throwaway PostgreSQL 16 from local binaries."""
import os
import subprocess

import pytest

from tests.testbed import BACKEND, stamp_by_app_clock, throwaway_database


@pytest.fixture(scope="session")
def database_url():
    if url := os.environ.get("DATABASE_URL"):
        yield url
        return
    with throwaway_database() as url:
        yield url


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
    stamp_by_app_clock()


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

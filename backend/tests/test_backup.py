"""The app's own backups (services/backup.py): made every night, kept for days, weeks and months, and put back whole."""
import datetime as dt
import io
import zipfile

import pytest
from sqlalchemy import text

from app.cli import main
from app.config import get_settings
from app.db import SessionLocal, get_engine
from app.services import backup, clock
from app.services.library import load_library
from tests.fixtures import training_week
from tests.test_accounts import login

SECRET = "correct horse battery"


@pytest.fixture(autouse=True)
def volume(tmp_path, monkeypatch):
    monkeypatch.setattr(get_settings(), "garmin_data_dir", str(tmp_path))
    return tmp_path


def at(monkeypatch, *when):
    monkeypatch.setattr(clock, "now", lambda: dt.datetime(*when, tzinfo=clock.tz()))


def everything():
    """All rows of all tables, as the database writes them."""
    with get_engine().connect() as conn:
        return {t: sorted(map(repr, conn.execute(text(f'select * from "{t}"')).all()))
                for t in backup._tables(conn) if t not in backup.NO_ROWS}


def names():
    return [p.name for _, _, p in backup.every()]


def test_a_backup_brings_everything_back(client, make_user, volume):
    with SessionLocal() as db:
        load_library(db)
    make_user()
    training_week.main(["alex"])
    user_id = client_id(client)
    (volume / str(user_id)).mkdir()
    (volume / str(user_id) / "removed.json").write_text('["42"]')
    (volume / str(user_id) / "api-key").write_text("secret-garmin-key")
    before = everything()
    assert len(before["set_logs"]) > 10 and len(before["exercises"]) > 100

    made = backup.make()
    with zipfile.ZipFile(made) as file:
        inside = file.namelist()
        assert f"files/{user_id}/removed.json" in inside and not [n for n in inside if "key" in n]
        assert not {"tables/auth_sessions.csv", "tables/jobs.csv"} & set(inside)
    assert made.stat().st_mode & 0o077 == 0  # for the app's own user only

    main(["clear-data", "alex"])
    (volume / str(user_id) / "removed.json").unlink()
    assert everything() != before
    assert main(["restore", made.name, "--yes"]) == 0
    assert everything() == before
    assert (volume / str(user_id) / "removed.json").read_text() == '["42"]'
    assert [n for n in names() if n.endswith("-before-restore.zip")]
    # New rows go on after the old ones, and the login works
    assert client.get("/api/auth/me").status_code == 401
    assert login(client, "alex", "secret-pw").status_code == 200
    assert client.post("/api/body-weight", json={"kg": 80, "date": clock.today().isoformat()}).status_code == 200


def client_id(client):
    login(client, "alex", "secret-pw")
    return client.get("/api/auth/me").json()["user"]["id"]


def test_a_backup_from_before_an_update(database_url, monkeypatch):
    """Tables as they were some versions ago: the changes since are made after the rows are back."""
    from sqlalchemy import create_engine, make_url
    old = make_url(database_url).set(database="before_update")
    with create_engine(database_url, isolation_level="AUTOCOMMIT").connect() as conn:
        conn.execute(text("drop database if exists before_update"))
        conn.execute(text("create database before_update"))
    engine = create_engine(old)
    monkeypatch.setattr(backup, "get_engine", lambda: engine)
    from alembic import command
    config = backup._alembic()
    with engine.begin() as conn:
        config.attributes["connection"] = conn
        command.upgrade(config, "0010")
        conn.execute(text("insert into users (username, display_name, password_hash) values ('old', 'Old, \"quoted\"\nname', 'x')"))
    made = backup.before_update()
    assert made.name.endswith("-before-update.zip")
    with engine.begin() as conn:
        conn.execute(text("delete from users"))
    backup.restore(made.read_bytes())
    with engine.connect() as conn:
        assert conn.execute(text("select display_name, body_map from users")).all() == [('Old, "quoted"\nname', "male")]
    assert backup.before_update() is None  # up to date now
    engine.dispose()


def test_nothing_changes_when_the_file_is_no_good(client, make_user, capsys):
    make_user()
    before = everything()
    made = backup.make()
    data = made.read_bytes()
    assert main(["restore", "no-such-file", "--yes"]) == 1
    for bad in (b"hello", data[:-300], data[:2000] + b"\0" * 40 + data[2040:]):
        with pytest.raises(backup.BackupError):
            backup.restore(bad)
    newer = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(data)) as old, zipfile.ZipFile(newer, "w") as new:
        for name in old.namelist():
            body = old.read(name)
            new.writestr(name, body.replace(b'"revision": "', b'"revision": "9') if name == backup.MANIFEST else body)
    with pytest.raises(backup.BackupError, match="newer version"):
        backup.restore(newer.getvalue())
    assert everything() == before


def test_it_stays_as_it_was_when_putting_back_stops_halfway(client, make_user, monkeypatch):
    make_user()
    data = backup.make().read_bytes()
    before = everything()

    def stop(conn, file, table):
        raise RuntimeError("power cut")
    monkeypatch.setattr(backup, "_fill", stop)
    with pytest.raises(RuntimeError):
        backup.restore(data)
    assert everything() == before


def test_one_a_night(migrated, monkeypatch):
    at(monkeypatch, 2026, 12, 30, 1, 0)
    assert backup.nightly()  # the very first one at once
    assert backup.nightly() is None
    at(monkeypatch, 2026, 12, 31, 2, 59)
    assert backup.nightly() is None
    at(monkeypatch, 2026, 12, 31, 3, 1)
    assert backup.nightly().name == "sport-2026-12-31-0301.zip"
    at(monkeypatch, 2027, 1, 1, 21, 0)  # the NAS was off at night
    assert backup.nightly()


def test_what_stays(migrated, monkeypatch, volume):
    backup.folder().mkdir()
    day = dt.date(2025, 6, 1)
    while day <= dt.date(2026, 12, 30):
        (backup.folder() / f"sport-{day}-0300.zip").write_text("x")
        day += dt.timedelta(days=1)
    (backup.folder() / "sport-2026-12-30-0900.zip").write_text("x")
    (backup.folder() / "holiday.txt").write_text("not ours")
    for hour in range(5):
        (backup.folder() / f"sport-2026-12-01-0{hour}00-before-update.zip").write_text("x")
    backup.tidy()
    have = names()
    assert len([n for n in have if "before" in n]) == 3
    usual = [n[6:16] for n in have if "before" not in n]
    assert usual[:7] == [f"2026-12-{d}" for d in range(30, 23, -1)] and "sport-2026-12-30-0900.zip" in have
    assert usual[7:9] == ["2026-12-20", "2026-12-13"]  # the last day of a week
    assert usual[9:] == ["2026-11-30", "2026-10-31", "2026-09-30", "2026-08-31", "2026-07-31", "2026-06-30",
                         "2026-05-31", "2026-04-30", "2026-03-31", "2026-02-28", "2026-01-31"]
    assert (backup.folder() / "holiday.txt").exists()


def test_a_failed_one_is_said(client, make_user, monkeypatch):
    make_user()
    login(client, "alex", "secret-pw")
    at(monkeypatch, 2026, 12, 20, 3, 0)
    backup.make()
    monkeypatch.setattr(backup, "_write", lambda path: (_ for _ in ()).throw(OSError("No space left on device")))
    at(monkeypatch, 2026, 12, 21, 3, 0)
    with pytest.raises(OSError):
        backup.nightly()
    seen = client.get("/api/backup").json()
    assert seen["error"] == "No space left on device" and seen["late"] is False
    assert client.post("/api/backup").status_code == 409
    assert not [p for p in backup.folder().iterdir() if p.name.startswith(".part")]
    at(monkeypatch, 2026, 12, 23, 3, 1)
    assert client.get("/api/backup").json()["late"] is True


def test_the_copy_for_the_phone(client, make_user):
    make_user()
    make_user("sam", "secret-pw", "Sam")
    login(client, "alex", "secret-pw")
    name = client.post("/api/backup").json()["last"]["name"]
    assert client.get(f"/api/backup/files/{name}").status_code == 409  # no password yet
    assert client.put("/api/backup/password", json={"password": "short"}).status_code == 400
    assert client.put("/api/backup/password", json={"password": SECRET}).json()["password"] is True
    assert backup._password_file().stat().st_mode & 0o077 == 0
    r = client.get(f"/api/backup/files/{name}")
    assert name.replace(".zip", ".backup") in r.headers["content-disposition"]
    assert backup.is_encrypted(r.content) and b"manifest.json" not in r.content
    assert backup.check(io.BytesIO(backup.decrypt(r.content, SECRET)))["rows"]["users"] == 2
    with pytest.raises(backup.BackupError, match="password is wrong"):
        backup.decrypt(r.content, "another password")
    assert client.get("/api/backup/files/status.json").status_code == 409
    # It holds everybody's data, so only the first account gets it
    login(client, "sam", "secret-pw")
    assert client.get("/api/backup").json()["admin"] is False
    assert client.get(f"/api/backup/files/{name}").status_code == 409
    assert client.put("/api/backup/password", json={"password": SECRET}).status_code == 409
    client.post("/api/auth/logout")
    assert client.get("/api/backup").status_code == 401


def test_put_back_from_the_phone(client, make_user, tmp_path, capsys):
    make_user()
    copy = tmp_path / "copy.backup"
    copy.write_bytes(backup.encrypt(backup.make().read_bytes(), SECRET))
    make_user("later", "secret-pw", "Later")
    assert main(["restore", str(copy), "--password", "not this one", "--yes"]) == 1
    assert main(["restore", str(copy), "--password", SECRET, "--yes"]) == 0
    with SessionLocal() as db:
        assert db.scalar(text("select string_agg(username, ',') from users")) == "alex"


def test_the_start_makes_one_only_before_a_change(migrated):
    assert main(["backup", "--before-update"]) == 0
    assert names() == []
    dockerfile = (backup.BACKEND / "Dockerfile").read_text()
    assert dockerfile.index("backup --before-update") < dockerfile.index("alembic upgrade head")

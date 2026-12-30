"""The app's own backups (2026-12-30; the owner: the NAS stays the home of the data, a copy goes to the phone).

The worker writes one every night, and the api one before an update changes the tables. A backup is a ZIP with one CSV
per table, `manifest.json` (the version of the tables, rows per table) and the few small files the import needs; the
original Garmin recordings, the Garmin keys, the logins and the .env are not in it. The Android app keeps
copies in its own storage (js/components/phone-backup.js). Settings › Backup puts one back, and so does `app.cli restore`.

CSV through COPY, not pg_dump: the image has no PostgreSQL tools, and it can be read and put back with any version.
"""
import csv
import datetime as dt
import io
import json
import logging
import os
import re
import tempfile
import threading
import zipfile
import zlib
from pathlib import Path
from typing import Any

import psycopg
from psycopg import sql
from sqlalchemy import Connection, inspect, text
from sqlalchemy.exc import DBAPIError, OperationalError
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import SessionLocal, get_engine
from app.models import User
from app.services import clock
from app.services.exercises import is_admin
from app.services.garmin_sync import data_dir
from app.services.library import load_library
from app.services.training import Conflict

log = logging.getLogger(__name__)

NIGHT_HOUR = 3
KEEP_DAYS, KEEP_WEEKS, KEEP_MONTHS = 7, 4, 12
KEEP_BEFORE = 3  # of those made before an update or before another backup was put back
STALE = dt.timedelta(days=3)
MOST_BYTES = 500 * 1024 * 1024  # of a file that is imported; a year of training is about one

NAME = re.compile(r"sport-(\d{4}-\d\d-\d\d)-(\d{4})(-before-(?:update|restore))?\.zip")
MANIFEST = "manifest.json"
STATUS = "status.json"
FORMAT = 1
# Only the table itself is made again: who is logged in where, and jobs that ran at that moment, mean nothing later.
NO_ROWS = {"auth_sessions", "jobs"}
USER_FILES = ("removed.json", "removed-times.json", "hr-zones.json")  # of the import, per user
BACKEND = Path(__file__).resolve().parents[2]


_putting_back = threading.Lock()


class BackupError(ValueError):
    """Something that cannot be done, with a sentence for the user."""


def folder() -> Path:
    return Path(get_settings().backup_dir or data_dir() / "backups")


# ---- making one


def make(before: str = "") -> Path:
    """Writes a backup and reads it again. `before`: "update" or "restore" for one that is not the nightly one."""
    where = folder()
    where.mkdir(parents=True, exist_ok=True, mode=0o700)
    name = f"sport-{clock.now():%Y-%m-%d-%H%M}{f'-before-{before}' if before else ''}.zip"
    handle, part = tempfile.mkstemp(prefix=".part-", dir=where)
    os.close(handle)
    try:
        _write(Path(part))
        check(Path(part))
        os.replace(part, where / name)  # mkstemp made it readable for this user only
    except Exception as exc:
        Path(part).unlink(missing_ok=True)
        _note_failure(exc)
        raise
    (where / STATUS).unlink(missing_ok=True)
    tidy()
    return where / name


def _write(path: Path) -> None:
    with get_engine().connect().execution_options(isolation_level="REPEATABLE READ") as conn, conn.begin():
        rows = {}
        with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as out:
            for table, columns in _tables(conn).items():
                rows[table] = 0
                if table in NO_ROWS:
                    continue
                cursor = conn.connection.cursor()
                copy = sql.SQL("COPY {} ({}) TO STDOUT WITH (FORMAT csv, HEADER)").format(_name(table), _names(columns))
                with out.open(f"tables/{table}.csv", "w", force_zip64=True) as file, cursor.copy(copy) as data:
                    for block in data:
                        file.write(block)
                rows[table] = conn.execute(text(f'select count(*) from "{table}"')).scalar_one()
            for user_id in conn.execute(text("select id from users order by id")).scalars():
                for file_name in USER_FILES:
                    file = data_dir() / str(user_id) / file_name
                    if file.is_file():
                        out.write(file, f"files/{user_id}/{file_name}")
            out.writestr(MANIFEST, json.dumps({
                "format": FORMAT, "made": clock.now().isoformat(timespec="seconds"), "revision": _revision(conn), "rows": rows}))


def _tables(conn: Connection) -> dict[str, list[str]]:
    look = inspect(conn)
    return {t: [c["name"] for c in look.get_columns(t)] for t in sorted(look.get_table_names()) if t != "alembic_version"}


def _name(table: str) -> sql.Identifier:
    return sql.Identifier("public", table)


def _names(columns: list[str]) -> sql.Composed:
    return sql.SQL(", ").join(map(sql.Identifier, columns))


def _revision(conn: Connection) -> str | None:
    if not inspect(conn).has_table("alembic_version"):
        return None
    return conn.execute(text("select version_num from alembic_version")).scalar()


def check(path: Path | io.BytesIO) -> dict[str, Any]:
    """Reads a backup to the end: every table is there with as many rows as were counted. Returns its manifest."""
    try:
        with zipfile.ZipFile(path) as file:
            manifest = json.loads(file.read(MANIFEST))
            if manifest["format"] != FORMAT:
                raise BackupError("This backup was made by a newer version of the app. Update the app first.")
            for table, expected in manifest["rows"].items():
                if table in NO_ROWS:
                    continue
                with file.open(f"tables/{table}.csv") as raw:  # reading to the end checks its checksum too
                    found = sum(1 for _ in csv.reader(io.TextIOWrapper(raw, "utf-8", newline=""))) - 1
                if found != expected:
                    raise BackupError(f"The backup is not whole: {table} has {found} of {expected} rows.")
            if not manifest["rows"].get("users"):
                raise BackupError("There is no account in this backup, so nobody could sign in after it.")
    except BackupError:
        raise
    except (zipfile.BadZipFile, zlib.error, csv.Error, KeyError, EOFError, ValueError, TypeError, AttributeError, NotImplementedError, RuntimeError) as exc:
        raise BackupError("This file is no backup of the app, or it is damaged.") from exc
    return manifest


# ---- when, and how many stay


def every() -> list[tuple[dt.datetime, str, Path]]:
    """(when, why, file), the newest first."""
    out = []
    for path in folder().iterdir() if folder().is_dir() else ():
        if m := NAME.fullmatch(path.name):
            made = dt.datetime.strptime(m[1] + m[2], "%Y-%m-%d%H%M").replace(tzinfo=clock.tz())
            out.append((made, m[3] or "", path))
    return sorted(out, key=lambda b: (b[0], b[1]), reverse=True)


def usual() -> list[tuple[dt.datetime, Path]]:
    return [(made, path) for made, why, path in every() if not why]


def nightly() -> Path | None:
    """Called in every pass of the worker: one a day from three o'clock on, or later when the NAS was off then."""
    now, have = clock.now(), usual()
    if have and (have[0][0].date() >= now.date() or now.hour < NIGHT_HOUR):
        return None
    return make()


def before_update() -> Path | None:
    """Before the tables change (the api's start). None when there is nothing to change, or nothing to lose yet."""
    from alembic.script import ScriptDirectory
    with get_engine().connect() as conn:
        revision = _revision(conn)
        if revision is None or revision == ScriptDirectory.from_config(_alembic()).get_current_head():
            return None
    return make("update")


def before_restore() -> Path | None:
    """What is there now, before another backup takes its place. None in a database without tables."""
    with get_engine().connect() as conn:
        if _revision(conn) is None:
            return None
    return make("restore")


def tidy() -> None:
    """The newest of each of the last days, weeks and months that have one stays."""
    keep: set[Path] = set()
    for key, most in ((lambda d: d.date(), KEEP_DAYS), (lambda d: d.isocalendar()[:2], KEEP_WEEKS),
                      (lambda d: (d.year, d.month), KEEP_MONTHS)):
        newest: dict[Any, Path] = {}
        for made, path in usual():
            newest.setdefault(key(made), path)
        keep.update(list(newest.values())[:most])
    keep.update([path for _, why, path in every() if why][:KEEP_BEFORE])
    for _, _, path in every():
        if path not in keep:
            path.unlink(missing_ok=True)


def _note_failure(exc: Exception) -> None:
    try:
        status = folder() / STATUS
        since = json.loads(status.read_text())["since"] if status.exists() else clock.now().isoformat(timespec="seconds")
        reason = str(exc).strip().splitlines()[0][:200] if str(exc).strip() else type(exc).__name__
        status.write_text(json.dumps({"since": since, "error": reason}))
    except (OSError, ValueError, KeyError):  # a full disk: the age of the last backup says it all the same
        log.warning("Could not note that the backup failed")


# ---- the page in Settings


def view(db: Session, user: User) -> dict[str, Any]:
    have = usual()
    try:
        failed = json.loads((folder() / STATUS).read_text())
    except (OSError, ValueError):
        failed = None
    return {
        "admin": is_admin(db, user),
        "last": {"name": have[0][1].name, "at": have[0][0].isoformat(), "kB": round(have[0][1].stat().st_size / 1000)} if have else None,
        "count": len(have),
        "oldest": have[-1][0].isoformat() if have else None,
        "late": clock.now() - have[0][0] > STALE if have else failed is not None,
        "error": failed["error"] if failed else None,
        # What can be put back, also what was there before an update or before another one was put back
        "kept": [{"name": path.name, "at": made.isoformat(), "before": why.removeprefix("-before-") or None}
                 for made, why, path in every()] if is_admin(db, user) else [],
    }


def _only_admin(db: Session, user: User) -> None:
    if not is_admin(db, user):  # a backup holds everybody's data
        raise Conflict("Only the first account can do this: a backup holds the data of every account.")


def make_now(db: Session, user: User) -> dict[str, Any]:
    _only_admin(db, user)
    try:
        make()
    except Exception as exc:
        log.exception("Backup failed")
        raise Conflict("The backup did not work. The reason is in Settings › Backup.") from exc
    return view(db, user)


# ---- the copy for the phone


def copy_of(db: Session, user: User, name: str) -> bytes:
    """One of the nightly backups."""
    _only_admin(db, user)
    path = next((p for _, p in usual() if p.name == name), None)
    if path is None:
        raise Conflict("This backup is not there any more.")
    return path.read_bytes()


# ---- putting one back


def about(data: bytes) -> dict[str, Any]:
    """What is in a file, before anything is replaced with it."""
    manifest = check(io.BytesIO(data))
    rows = manifest["rows"]
    return {"at": manifest["made"], "accounts": rows["users"], "activities": rows.get("activities", 0), "sets": rows.get("set_logs", 0)}


def look_into(db: Session, user: User, data: bytes) -> dict[str, Any]:
    _only_admin(db, user)
    try:
        return about(data)
    except BackupError as exc:
        raise Conflict(str(exc)) from exc


def put_back(db: Session, user: User, data: bytes | None = None, name: str = "") -> dict[str, Any]:
    """From Settings › Backup: a file, or one that lies here by its name. Everybody has to sign in again afterwards."""
    _only_admin(db, user)
    if data is None:
        path = next((p for _, _, p in every() if p.name == name), None)
        if path is None:
            raise Conflict("This backup is not there any more.")
        data = path.read_bytes()
    db.close()  # this request has read who is asking, and would stand in its own way
    try:
        replace(data)
    except BackupError as exc:
        raise Conflict(f"Nothing changed. {exc}") from exc
    except Exception as exc:  # before_restore: a full disk, for example
        log.exception("Putting a backup back failed")
        raise Conflict("Nothing changed. What is there now could not be backed up first.") from exc
    return {"message": "The backup is back. Sign in again."}


def replace(data: bytes) -> Path | None:
    """Keeps what is there now as a backup, then puts this one back. Returns the one it kept."""
    if not _putting_back.acquire(blocking=False):
        raise BackupError("Another backup is being put back right now.")
    try:
        check(io.BytesIO(data))
        kept = before_restore()
        restore(data)
        try:
            with SessionLocal() as db:  # as at every start: the exercises of this version
                load_library(db)
        except Exception:  # the backup is back by now, and the next start loads them
            log.exception("The exercise library was not loaded after a backup was put back")
        return kept
    finally:
        _putting_back.release()


def _alembic():
    from alembic.config import Config
    config = Config(str(BACKEND / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND / "migrations"))
    return config


def restore(data: bytes) -> dict[str, Any]:
    """Replaces everything in the database with the backup, all or nothing: the tables as they were then, the rows, and
    then the changes to the tables since. Returns the manifest. The caller makes a backup of what is there now."""
    from alembic.script import ScriptDirectory

    manifest = check(io.BytesIO(data))
    config = _alembic()
    if manifest["revision"] not in {s.revision for s in ScriptDirectory.from_config(config).walk_revisions()}:
        raise BackupError("This backup was made by a newer version of the app. Update the app first.")
    try:
        _replace_all(data, manifest, config)
    except OperationalError as exc:
        raise BackupError("The app is busy right now. Try again in a minute.") from exc
    except (DBAPIError, psycopg.Error, KeyError) as exc:
        log.exception("Putting a backup back failed")
        raise BackupError("This file does not fit the app.") from exc
    finally:
        get_engine().dispose()
    return manifest


def _replace_all(data: bytes, manifest: dict[str, Any], config: Any) -> None:
    from alembic import command

    with zipfile.ZipFile(io.BytesIO(data)) as file:
        with get_engine().begin() as conn:
            conn.execute(text("set local lock_timeout = '30s'"))
            conn.execute(text("drop schema public cascade"))
            conn.execute(text("create schema public"))
            config.attributes["connection"] = conn
            command.upgrade(config, manifest["revision"])
            conn.execute(text("set local session_replication_role = replica"))  # rows come table by table, not in order
            tables = _tables(conn)
            for table in tables:  # what the migrations put in themselves is in the backup as well
                conn.execute(text(f'delete from "{table}"'))
            for table in manifest["rows"]:
                if table not in NO_ROWS:
                    _fill(conn, file, table, tables[table])
            conn.execute(text("set local session_replication_role = origin"))
            command.upgrade(config, "head")
        for name in file.namelist():
            if m := re.fullmatch(r"files/(\d+)/([a-z-]+\.json)", name):
                if m[2] in USER_FILES:
                    target = data_dir() / m[1] / m[2]
                    try:
                        target.parent.mkdir(parents=True, exist_ok=True)
                        target.write_bytes(file.read(name))
                    except OSError:  # the rows are in by now; these only spare the import some work
                        log.exception("Could not put %s back", name)


def _fill(conn: Connection, file: zipfile.ZipFile, table: str, known: list[str]) -> None:
    with file.open(f"tables/{table}.csv") as raw:
        columns = next(csv.reader([raw.readline().decode()]))
        if unknown := set(columns) - set(known):  # the file can come from anywhere, and names go into the SQL below
            raise KeyError(f"{table}: {unknown}")
        cursor = conn.connection.cursor()
        copy = sql.SQL("COPY {} ({}) FROM STDIN WITH (FORMAT csv)").format(_name(table), _names(columns))
        with cursor.copy(copy) as data:
            while block := raw.read(1 << 16):
                data.write(block)
    for column in columns:
        counter = conn.execute(text("select pg_get_serial_sequence(:t, :c)"), {"t": f'public."{table}"', "c": column}).scalar()
        if counter:  # the next new row gets the number after the highest one
            conn.execute(text(f'select setval(:s, coalesce(max("{column}"), 0) + 1, false) from "{table}"'), {"s": counter})

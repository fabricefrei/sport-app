"""The app's own backups (2026-12-30; the owner: the NAS stays the home of the data, a copy goes to the phone).

The worker writes one every night, and the api one before an update changes the tables. A backup is a ZIP with one CSV
per table, `manifest.json` (the version of the tables, rows per table) and the few small files the import needs; the
original Garmin recordings, the Garmin keys, the logins and the .env are not in it. The Android app fetches it encrypted
with a password the first account chose (js/components/phone-backup.js). `app.cli restore` puts one back.

CSV through COPY, not pg_dump: the image has no PostgreSQL tools, and it can be read and put back with any version.
"""
import csv
import datetime as dt
import hashlib
import io
import json
import logging
import os
import re
import tempfile
import zipfile
from pathlib import Path
from typing import Any

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from psycopg import sql
from sqlalchemy import Connection, inspect, text
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_engine
from app.models import User
from app.services import clock
from app.services.exercises import is_admin
from app.services.garmin_sync import data_dir
from app.services.training import Conflict

log = logging.getLogger(__name__)

NIGHT_HOUR = 3
KEEP_DAYS, KEEP_WEEKS, KEEP_MONTHS = 7, 4, 12
KEEP_BEFORE = 3  # of those made before an update or before another backup was put back
STALE = dt.timedelta(days=3)
MIN_PASSWORD = 8

NAME = re.compile(r"sport-(\d{4}-\d\d-\d\d)-(\d{4})(-before-(?:update|restore))?\.zip")
MANIFEST = "manifest.json"
STATUS = "status.json"
FORMAT = 1
# Only the table itself is made again: who is logged in where, and jobs that ran at that moment, mean nothing later.
NO_ROWS = {"auth_sessions", "jobs"}
USER_FILES = ("removed.json", "removed-times.json", "hr-zones.json")  # of the import, per user
BACKEND = Path(__file__).resolve().parents[2]

MAGIC = b"SPORTBK1"  # then 16 bytes salt, 12 bytes nonce, AES-256-GCM
SCRYPT = {"n": 2**16, "r": 8, "p": 1, "maxmem": 128 * 1024 * 1024, "dklen": 32}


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
    except (zipfile.BadZipFile, KeyError, EOFError, json.JSONDecodeError) as exc:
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
        "password": password() is not None,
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


def _password_file() -> Path:
    return data_dir() / "backup-password"  # like the Garmin keys: a file on the volume, never in the database


def password() -> str | None:
    try:
        return _password_file().read_text("utf-8") or None
    except OSError:
        return None


def set_password(db: Session, user: User, value: str) -> dict[str, Any]:
    _only_admin(db, user)
    if len(value) < MIN_PASSWORD:
        raise BackupError(f"Use a password with at least {MIN_PASSWORD} characters.")
    path = _password_file()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.unlink(missing_ok=True)
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf-8") as file:
        file.write(value)
    return view(db, user)


def copy_of(db: Session, user: User, name: str) -> bytes:
    """One of the nightly backups, encrypted."""
    _only_admin(db, user)
    secret = password()
    if secret is None:
        raise Conflict("Choose a password for the copies first.")
    path = next((p for _, p in usual() if p.name == name), None)
    if path is None:
        raise Conflict("This backup is not there any more.")
    return encrypt(path.read_bytes(), secret)


def encrypt(data: bytes, secret: str) -> bytes:
    salt, nonce = os.urandom(16), os.urandom(12)
    return MAGIC + salt + nonce + AESGCM(_key(secret, salt)).encrypt(nonce, data, MAGIC)


def is_encrypted(data: bytes) -> bool:
    return data.startswith(MAGIC)


def decrypt(data: bytes, secret: str) -> bytes:
    at = len(MAGIC)
    salt, nonce, rest = data[at:at + 16], data[at + 16:at + 28], data[at + 28:]
    try:
        return AESGCM(_key(secret, salt)).decrypt(nonce, rest, MAGIC)
    except (InvalidTag, ValueError) as exc:
        raise BackupError("The password is wrong, or the file is damaged.") from exc


def _key(secret: str, salt: bytes) -> bytes:
    return hashlib.scrypt(secret.encode(), salt=salt, **SCRYPT)


# ---- putting one back


def _alembic():
    from alembic.config import Config
    config = Config(str(BACKEND / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND / "migrations"))
    return config


def restore(data: bytes) -> dict[str, Any]:
    """Replaces everything in the database with the backup, all or nothing: the tables as they were then, the rows, and
    then the changes to the tables since. Returns the manifest. The caller makes a backup of what is there now."""
    from alembic import command
    from alembic.script import ScriptDirectory

    manifest = check(io.BytesIO(data))
    config = _alembic()
    if manifest["revision"] not in {s.revision for s in ScriptDirectory.from_config(config).walk_revisions()}:
        raise BackupError("This backup was made by a newer version of the app. Update the app first.")
    with zipfile.ZipFile(io.BytesIO(data)) as file:
        with get_engine().begin() as conn:
            conn.execute(text("set local lock_timeout = '30s'"))
            conn.execute(text("drop schema public cascade"))
            conn.execute(text("create schema public"))
            config.attributes["connection"] = conn
            command.upgrade(config, manifest["revision"])
            conn.execute(text("set local session_replication_role = replica"))  # rows come table by table, not in order
            for table in _tables(conn):  # what the migrations put in themselves is in the backup as well
                conn.execute(text(f'delete from "{table}"'))
            for table in manifest["rows"]:
                if table not in NO_ROWS:
                    _fill(conn, file, table)
            conn.execute(text("set local session_replication_role = origin"))
            command.upgrade(config, "head")
        for name in file.namelist():
            if m := re.fullmatch(r"files/(\d+)/([a-z-]+\.json)", name):
                if m[2] in USER_FILES:
                    target = data_dir() / m[1] / m[2]
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_bytes(file.read(name))
    get_engine().dispose()
    return manifest


def _fill(conn: Connection, file: zipfile.ZipFile, table: str) -> None:
    with file.open(f"tables/{table}.csv") as raw:
        columns = next(csv.reader([raw.readline().decode()]))
        cursor = conn.connection.cursor()
        copy = sql.SQL("COPY {} ({}) FROM STDIN WITH (FORMAT csv)").format(_name(table), _names(columns))
        with cursor.copy(copy) as data:
            while block := raw.read(1 << 16):
                data.write(block)
    for column in columns:
        counter = conn.execute(text("select pg_get_serial_sequence(:t, :c)"), {"t": f'public."{table}"', "c": column}).scalar()
        if counter:  # the next new row gets the number after the highest one
            conn.execute(text(f'select setval(:s, coalesce(max("{column}"), 0) + 1, false) from "{table}"'), {"s": counter})

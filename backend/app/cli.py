import argparse
import getpass
import io
import sys

from sqlalchemy import select

from app.db import SessionLocal
from app.models import User, UserSettings
from app.services.auth import hash_password


def create_user(args: argparse.Namespace) -> int:
    password = args.password or getpass.getpass("Password: ")
    if not password:
        print("Password must not be empty", file=sys.stderr)
        return 1
    with SessionLocal() as db:
        if db.scalar(select(User).where(User.username == args.username)):
            print(f"User {args.username} already exists", file=sys.stderr)
            return 1
        user = User(
            username=args.username, display_name=args.name or args.username,
            password_hash=hash_password(password),
        )
        db.add(user)
        db.flush()
        db.add(UserSettings(user_id=user.id))
        db.commit()
    print(f"Created user {args.username}")
    return 0


def clear_data(args: argparse.Namespace) -> int:
    from app.services.start_over import clear_user_data

    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.username == args.username))
        if user is None:
            print(f"No user {args.username}", file=sys.stderr)
            return 1
        clear_user_data(db, user)
    print(f"Deleted the training data of {args.username}; the login and settings are kept")
    return 0


def list_users(args: argparse.Namespace) -> int:
    from app.services import accounts

    with SessionLocal() as db:
        for user in accounts.list_all(db):
            print(f"{user.username}\t{user.display_name}\tcreated {user.created_at:%Y-%m-%d %H:%M}")
    return 0


def delete_user(args: argparse.Namespace) -> int:
    from app.services import accounts

    with SessionLocal() as db:
        user = accounts.find(db, args.username)
        if user is None:
            print(f"No user {args.username}", file=sys.stderr)
            return 1
        if not args.yes:
            answer = input(f"Delete {user.username} ({user.display_name}) with all its training data? Type the name again: ")
            if answer.strip().lower() != user.username:
                print("Nothing deleted.")
                return 1
        accounts.remove(db, user.id)
    print(f"Deleted the account {args.username} and its data")
    return 0


def bootstrap(args: argparse.Namespace) -> int:
    """Every start in Docker: load the exercise library (repeatable). First start only: create the user from
    APP_USER / APP_PASSWORD when the app has no account yet (it starts empty)."""
    import os

    from app.services.library import load_library

    with SessionLocal() as db:
        count = load_library(db)
    print(f"Exercise library: {count} exercises")
    username = os.environ.get("APP_USER", "").strip().lower()
    password = os.environ.get("APP_PASSWORD", "")
    if not username or not password:
        print("bootstrap: APP_USER / APP_PASSWORD not set, no user created")
        return 0
    with SessionLocal() as db:
        if db.scalar(select(User.id).limit(1)) is not None:
            return 0  # only ever on an empty app: a changed APP_USER later must not add a second account
    ns = argparse.Namespace(username=username, password=password, name=os.environ.get("APP_DISPLAY_NAME") or username)
    return 1 if create_user(ns) else 0


def wait_db(args: argparse.Namespace) -> int:
    """Wait until the database answers. On failure say in plain words what to check, instead of a stack trace."""
    import time

    from sqlalchemy import make_url, text
    from sqlalchemy.exc import OperationalError

    from app.config import get_settings
    from app.db import get_engine

    url = make_url(get_settings().db_url) if isinstance(get_settings().db_url, str) else get_settings().db_url
    where = f"{url.host}:{url.port or 5432}"
    error = ""
    for attempt in range(args.tries):
        try:
            with get_engine().connect() as conn:
                conn.execute(text("select 1"))
            if attempt:
                print(f"Database at {where} is ready.")
            return 0
        except OperationalError as e:
            error = str(e.orig).strip().splitlines()[0] if e.orig else str(e)
            if "password authentication failed" in error or "no password supplied" in error:
                break  # waiting does not help
            if attempt == 0:
                print(f"Waiting for the database at {where} ...", flush=True)
            time.sleep(args.pause)
    print(f"\nCANNOT START: no connection to the database at {where}.\n  Reason: {error}", file=sys.stderr)
    if "password authentication failed" in error:
        print("  The database was created with a different POSTGRES_PASSWORD than the one in .env now.\n"
              "  Put the first password back into .env (the database keeps the one from its first start).", file=sys.stderr)
    elif url.host in ("localhost", "127.0.0.1", "::1"):
        print("  Inside Docker the database is the container 'db', not localhost.\n"
              "  Use the current compose file (it sets POSTGRES_HOST=db); DATABASE_URL in .env is then ignored.", file=sys.stderr)
    else:
        print("  Check that the 'db' container is running and healthy, and that POSTGRES_PASSWORD is set in .env.", file=sys.stderr)
    return 1


def backup(args: argparse.Namespace) -> int:
    from app.services import backup as svc

    try:
        made = svc.before_update() if args.before_update else svc.make()
    except Exception as exc:
        print(f"BACKUP FAILED: {exc}", file=sys.stderr)
        return 0 if args.before_update else 1  # an update goes on: before this there was no backup at all
    if made:
        print(f"Backup written: {made}")
    return 0


def list_backups(args: argparse.Namespace) -> int:
    from app.services import backup as svc

    for made, why, path in svc.every():
        print(f"{path.name}\t{made:%d.%m.%Y %H:%M}\t{path.stat().st_size // 1000} kB{why.replace('-', ' ')}")
    return 0


def restore(args: argparse.Namespace) -> int:
    """Puts a backup back: a file, or the name of one that `backups` lists. Everything in the app is replaced."""
    from pathlib import Path

    from app.services import backup as svc

    path = Path(args.backup)
    if not path.is_file():
        path = svc.folder() / Path(args.backup).name
    if not path.is_file():
        print(f"There is no file {args.backup}, and no backup of that name. `backups` lists them.", file=sys.stderr)
        return 1
    try:
        data = path.read_bytes()
        if svc.is_encrypted(data):
            data = svc.decrypt(data, args.password or getpass.getpass("Password of the backup: "))
        manifest = svc.check(io.BytesIO(data))
        rows = manifest["rows"]
        print(f"Backup of {manifest['made'][:16].replace('T', ' ')}: {rows.get('users', 0)} accounts, "
              f"{rows.get('activities', 0)} activities, {rows.get('set_logs', 0)} logged sets.")
        if not args.yes:
            answer = input("Everything in the app now is replaced by it, for every account. Type yes to go on: ")
            if answer.strip().lower() != "yes":
                print("Nothing changed.")
                return 1
        if (now := svc.before_restore()) is not None:
            print(f"What was there until now is kept as {now.name}")
        svc.restore(data)
    except svc.BackupError as exc:
        print(f"Nothing changed. {exc}", file=sys.stderr)
        return 1
    print("The backup is back. Restart the app now (Restart in the compose plugin) and sign in again.")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m app.cli")
    sub = parser.add_subparsers(dest="cmd", required=True)
    cu = sub.add_parser("create-user", help="Create a user")
    cu.add_argument("username", type=str.lower)
    cu.add_argument("--name", help="Display name")
    cu.add_argument("--password", help="Password (prompted if omitted)")
    cu.set_defaults(func=create_user)
    sub.add_parser("bootstrap", help="Create the APP_USER from the environment on first start").set_defaults(func=bootstrap)
    wd = sub.add_parser("wait-db", help="Wait for the database; explain what is wrong if it never answers")
    wd.add_argument("--tries", type=int, default=30)
    wd.add_argument("--pause", type=float, default=2.0)
    wd.set_defaults(func=wait_db)
    cd = sub.add_parser("clear-data", help="Delete a user's training data (plan, logs, profile); keeps the login")
    cd.add_argument("username", type=str.lower)
    cd.set_defaults(func=clear_data)
    sub.add_parser("list-users", help="List the accounts").set_defaults(func=list_users)
    du = sub.add_parser("delete-user", help="Delete an account with all its data (asks to type the name again)")
    du.add_argument("username", type=str.lower)
    du.add_argument("--yes", action="store_true", help="Do not ask")
    du.set_defaults(func=delete_user)
    bk = sub.add_parser("backup", help="Write a backup now")
    bk.add_argument("--before-update", action="store_true", help="Only when this version changes the tables (the api's start)")
    bk.set_defaults(func=backup)
    sub.add_parser("backups", help="List the backups").set_defaults(func=list_backups)
    rs = sub.add_parser("restore", help="Replace everything in the app with a backup")
    rs.add_argument("backup", help="A file (also one from the phone), or a name from `backups`")
    rs.add_argument("--password", help="Of a file from the phone (asked for if omitted)")
    rs.add_argument("--yes", action="store_true", help="Do not ask")
    rs.set_defaults(func=restore)
    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())

import argparse
import getpass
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


def seed_sample(args: argparse.Namespace) -> int:
    from pathlib import Path

    from app.services.seed import seed_sample as run

    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.username == args.username))
        if user is None:
            print(f"No user {args.username}; create it first", file=sys.stderr)
            return 1
        run(db, user, path=Path(args.file) if args.file else None)
    print(f"Loaded the sample data for {args.username}")
    return 0


def bootstrap(args: argparse.Namespace) -> int:
    """First start in Docker: create the user from APP_USER / APP_PASSWORD if it does not exist yet,
    and fill it with the sample data when SEED_SAMPLE_DATA is true. Does nothing on later starts."""
    import os

    username = os.environ.get("APP_USER", "").strip().lower()
    password = os.environ.get("APP_PASSWORD", "")
    if not username or not password:
        print("bootstrap: APP_USER / APP_PASSWORD not set, no user created")
        return 0
    with SessionLocal() as db:
        if db.scalar(select(User).where(User.username == username)):
            return 0
    ns = argparse.Namespace(username=username, password=password, name=os.environ.get("APP_DISPLAY_NAME") or username)
    if create_user(ns):
        return 1
    if os.environ.get("SEED_SAMPLE_DATA", "").lower() in ("1", "true", "yes"):
        return seed_sample(argparse.Namespace(username=username, file=None))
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
    ss = sub.add_parser("seed-sample", help="Fill an existing user with the sample data (replaces their training data)")
    ss.add_argument("username", type=str.lower)
    ss.add_argument("--file", help="Sample data file (default: data/seed/sample-data.json)")
    ss.set_defaults(func=seed_sample)
    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())

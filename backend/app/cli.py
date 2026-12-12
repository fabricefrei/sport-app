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


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m app.cli")
    sub = parser.add_subparsers(dest="cmd", required=True)
    cu = sub.add_parser("create-user", help="Create a user")
    cu.add_argument("username")
    cu.add_argument("--name", help="Display name")
    cu.add_argument("--password", help="Password (prompted if omitted)")
    cu.set_defaults(func=create_user)
    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())

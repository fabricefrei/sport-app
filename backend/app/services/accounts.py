"""Accounts: sign-up, adding a person, removing an account.

Sign-up from the start screen is open only while the app has no account at all (the very first start). After that
an account is added by someone who is already signed in (Me › Accounts) or with `app.cli create-user`. A wrong
password at login never creates anything.
"""
import re
import shutil

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.models import User, UserSettings
from app.services.auth import hash_password

USERNAME_RE = re.compile(r"[a-z0-9][a-z0-9._-]{1,31}")
MIN_PASSWORD = 8


class AccountError(ValueError):
    """A request that cannot be done, with a sentence for the user."""


def normalize(username: str) -> str:
    return username.strip().lower()


def count(db: Session) -> int:
    return db.scalar(select(func.count()).select_from(User)) or 0


def signup_open(db: Session) -> bool:
    return count(db) == 0


def find(db: Session, username: str) -> User | None:
    return db.scalar(select(User).where(func.lower(User.username) == normalize(username)))


def create(db: Session, username: str, password: str, display_name: str = "") -> User:
    name = normalize(username)
    if not USERNAME_RE.fullmatch(name):
        raise AccountError("Use 2 to 32 letters or digits for the name (dot, dash and underscore are fine too).")
    if len(password) < MIN_PASSWORD:
        raise AccountError(f"Use a password with at least {MIN_PASSWORD} characters.")
    if find(db, name):
        raise AccountError(f"There is already an account called {name}.")
    user = User(username=name, display_name=display_name.strip()[:128] or name, password_hash=hash_password(password))
    db.add(user)
    db.flush()
    db.add(UserSettings(user_id=user.id))
    db.commit()
    return user


def list_all(db: Session) -> list[User]:
    return list(db.scalars(select(User).order_by(User.id)))


def remove(db: Session, user_id: int) -> None:
    """Delete an account with everything it holds (the database removes the rows by cascade) and its Garmin files."""
    from app.services.garmin_sync import user_dir

    db.execute(delete(User).where(User.id == user_id))
    db.commit()
    shutil.rmtree(user_dir(user_id), ignore_errors=True)

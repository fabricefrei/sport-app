"""Accounts: sign-up, adding a person, removing an account.

Sign-up from the start screen is open only while the app has no account at all (the very first start). After that
an account is added by someone who is already signed in (Settings › Account › Other accounts) or with `app.cli create-user`. A wrong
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


def update(db: Session, user: User, username: str | None = None, display_name: str | None = None,
           body_map: str | None = None, coach_drawings: str | None = None, coach_note: bool | None = None) -> User:
    """Change your own user name, display name, body map (male | female), when the coach draws exercises
    (off | missing | all) and/or whether it writes a note after a workout."""
    if username is not None:
        name = normalize(username)
        if not USERNAME_RE.fullmatch(name):
            raise AccountError("Use 2 to 32 letters or digits for the user name (dot, dash and underscore are fine too).")
        other = find(db, name)
        if other is not None and other.id != user.id:
            raise AccountError(f"There is already an account called {name}.")
        user.username = name
    if display_name is not None:
        if not display_name.strip():
            raise AccountError("Your name must not be empty.")
        user.display_name = display_name.strip()[:128]
    if body_map is not None:
        if body_map not in ("male", "female"):
            raise AccountError("The body map is male or female.")
        user.body_map = body_map
    if coach_drawings is not None:
        if coach_drawings not in ("off", "missing", "all"):
            raise AccountError("Coach drawings are off, missing or all.")
        user.coach_drawings = coach_drawings
    if coach_note is not None:
        user.coach_note = coach_note
    db.commit()
    return user


def change_password(db: Session, user: User, current: str, new: str, keep_token: str | None) -> None:
    """New password after checking the current one. Every other login of this account is signed out."""
    from app.models import AuthSession
    from app.services.auth import _hash_token, verify_password

    if not verify_password(current, user.password_hash):
        raise PermissionError("Your current password is wrong. Nothing was changed.")
    if len(new) < MIN_PASSWORD:
        raise AccountError(f"Use a password with at least {MIN_PASSWORD} characters.")
    user.password_hash = hash_password(new)
    q = delete(AuthSession).where(AuthSession.user_id == user.id)
    if keep_token:
        q = q.where(AuthSession.token_hash != _hash_token(keep_token))
    db.execute(q)
    db.commit()


def list_all(db: Session) -> list[User]:
    return list(db.scalars(select(User).order_by(User.id)))


def remove(db: Session, user_id: int) -> None:
    """Delete an account with everything it holds (the database removes the rows by cascade) and its Garmin files."""
    from app.services.garmin_sync import user_dir

    db.execute(delete(User).where(User.id == user_id))
    db.commit()
    shutil.rmtree(user_dir(user_id), ignore_errors=True)

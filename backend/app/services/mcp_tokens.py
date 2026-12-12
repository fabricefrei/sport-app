"""Access keys for the MCP server. A key is shown once when it is made; only its hash is stored."""
import datetime as dt
import hashlib
import secrets
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import ApiToken, User
from app.services import clock, fmt
from app.services.plan import NotFound
from app.services.training import Conflict

PREFIX = "sport_"
MAX_KEYS = 10
SEEN_EVERY = dt.timedelta(minutes=1)  # "last used" is written at most this often


def _hash(key: str) -> str:
    return hashlib.sha256(key.encode()).hexdigest()


def _when(at: dt.datetime | None) -> str:
    if at is None:
        return ""
    local = clock.local(at)
    return f"{fmt.day_month(local.date())} {fmt.clock(local)}"


def keys_view(db: Session, user: User) -> list[dict[str, Any]]:
    rows = db.scalars(select(ApiToken).where(ApiToken.user_id == user.id).order_by(ApiToken.id))
    return [{"id": str(t.id), "name": t.name, "created": _when(t.created_at), "lastUsed": _when(t.last_used_at)}
            for t in rows]


def status_text(db: Session, user: User) -> str:
    """One line for the Connections card, or "" without a key."""
    count, last = db.execute(select(func.count(), func.max(ApiToken.last_used_at)).where(ApiToken.user_id == user.id)).one()
    if not count:
        return ""
    return f"{count} access key{'s' if count != 1 else ''}, " + (f"last used {_when(last)}." if last else "not used yet.")


def create(db: Session, user: User, name: str) -> dict[str, Any]:
    """Returns the new key (this one time) and the list."""
    count = db.scalar(select(func.count()).select_from(ApiToken).where(ApiToken.user_id == user.id)) or 0
    if count >= MAX_KEYS:
        raise Conflict(f"There are already {MAX_KEYS} access keys. Remove one you no longer use first.")
    key = PREFIX + secrets.token_urlsafe(32)
    db.add(ApiToken(user_id=user.id, name=name.strip() or "AI app", token_hash=_hash(key)))
    db.commit()
    return {"key": key, "keys": keys_view(db, user)}


def remove(db: Session, user: User, key_id: str) -> list[dict[str, Any]]:
    row = db.scalar(select(ApiToken).where(ApiToken.user_id == user.id, ApiToken.id == int(key_id))
                    ) if key_id.isdigit() else None
    if row is None:
        raise NotFound(key_id)
    db.delete(row)
    db.commit()
    return keys_view(db, user)


def user_for(db: Session, key: str) -> User | None:
    """The user a key belongs to, or None. Notes when the key was used."""
    if not key.startswith(PREFIX):
        return None
    row = db.scalar(select(ApiToken).where(ApiToken.token_hash == _hash(key)))
    if row is None:
        return None
    now = clock.now()
    if row.last_used_at is None or now - row.last_used_at > SEEN_EVERY:
        row.last_used_at = now
        db.commit()
    return db.get(User, row.user_id)

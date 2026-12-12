from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import SessionLocal
from app.integrations import garmin_api
from app.models import Integration, User
from app.services import garmin_sync

KINDS = {  # kind -> name shown, in display order
    "garmin": "Garmin Connect",
    "mcp": "MCP server (plan from an AI app)",
    "withings": "Withings (partner)",
}
STATUS_LABELS = {"connected": "Connected", "running": "Running", "off": "Not connected", "error": "Error"}
OK_STATUSES = {"connected", "running"}


def integrations_view(db: Session, user: User) -> list[dict[str, Any]]:
    rows = {i.kind: i for i in db.scalars(select(Integration).where(Integration.user_id == user.id))}
    out = []
    for kind, name in KINDS.items():
        row = rows.get(kind)
        status = row.status if row else "off"
        item: dict[str, Any] = {
            "id": kind, "name": name, "status": STATUS_LABELS.get(status, status),
            "detail": row.detail if row else "", "ok": status in OK_STATUSES,
        }
        if kind == "mcp":
            item["ai"] = True  # shown only in AI mode
        out.append(item)
    return out


class GarminKeyError(ValueError):
    """The pasted key was refused by Garmin or could not be checked."""


def connect_garmin(db: Session, user: User, api_key: str) -> None:
    """Check the key with Garmin (one token exchange), then keep it on the volume, never in the database."""
    key = api_key.strip()
    try:
        garmin_sync.make_client(key).token()
    except garmin_api.GarminAuthError as exc:
        raise GarminKeyError("Garmin did not accept this key. Copy it again from Garmin Connect.") from exc
    except garmin_api.GarminError as exc:
        raise GarminKeyError(f"Could not reach Garmin to check the key: {exc}") from exc
    garmin_api.write_key(garmin_sync.data_dir(), user.id, key)
    row = garmin_sync.integration(db, user)
    row.status = "connected"
    row.detail = "Key saved. First import running."
    db.commit()


def disconnect_garmin(db: Session, user: User) -> None:
    """Forget the key. Imported activities, metrics and recordings stay."""
    garmin_api.delete_key(garmin_sync.data_dir(), user.id)
    row = garmin_sync.integration(db, user)
    row.status = "off"
    row.detail = "Disconnected. Imported data is kept."
    db.commit()


def garmin_sync_in_background(user_id: int) -> None:
    """Runs after the response (FastAPI background task) with its own database session."""
    with SessionLocal() as db:
        user = db.get(User, user_id)
        if user is None:
            return
        try:
            garmin_sync.sync(db, user)
        except Exception as exc:  # shown on the Connections card
            garmin_sync.record_error(db, user, exc)

from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import SessionLocal
from app.integrations import garmin_api
from app.models import Integration, User
from app.services import garmin_sync, mcp_tokens

KINDS = {  # kind -> name shown, in display order
    "garmin": "Garmin Connect",
    "health_connect": "Health Connect (Android)",
    "mcp": "MCP server (plan from an AI app)",
}
STATUS_LABELS = {"connected": "Connected", "running": "Running", "ready": "Ready", "off": "Not connected", "error": "Error"}
OK_STATUSES = {"connected", "running", "ready"}


def integrations_view(db: Session, user: User) -> list[dict[str, Any]]:
    rows = {i.kind: i for i in db.scalars(select(Integration).where(Integration.user_id == user.id))}
    out = []
    for kind, name in KINDS.items():
        row = rows.get(kind)
        status = row.status if row else "off"
        detail = row.detail if row else ""
        if kind == "garmin" and status != "off" and not garmin_connected(user):
            # No key on this server (for example a row left from an old import or a test says "connected"): say so.
            status, detail = "off", "Paste your personal API key from Garmin Connect to import your activities."
        if kind == "health_connect" and not detail:
            detail = "Workouts from other watches and apps on your phone, such as Withings or Samsung Health."
        if kind == "mcp":  # it runs inside the app; what counts is whether an AI app has a key
            detail = mcp_tokens.status_text(db, user)
            status = "ready" if detail else "off"
            detail = detail or "Make an access key to plan from Claude or another AI app, with the same tools as the coach."
        item: dict[str, Any] = {
            "id": kind, "name": name, "status": STATUS_LABELS.get(status, status),
            "detail": detail, "ok": status in OK_STATUSES,
        }
        if kind == "mcp":
            item["ai"] = True  # shown only in AI mode
        out.append(item)
    return out


def garmin_connected(user: User) -> bool:
    return bool(garmin_api.read_key(garmin_sync.data_dir(), user.id))


class GarminKeyError(ValueError):
    """The pasted key was refused by Garmin or could not be checked."""


def connect_garmin(db: Session, user: User, api_key: str) -> None:
    """Check the key with Garmin (one token exchange), then keep it on the volume, never in the database."""
    key = garmin_api.clean_key(api_key)
    try:
        garmin_sync.make_client(key).token()
    except garmin_api.GarminAuthError as exc:
        raise GarminKeyError(f"Garmin did not accept this key. Copy it again from Garmin Connect. ({exc})") from exc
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

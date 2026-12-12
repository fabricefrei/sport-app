from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Integration, User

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

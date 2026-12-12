"""Profile, focus notes, own activities and availability, as the frontend shows them."""
import datetime as dt
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import FocusNote, Integration, OwnActivity, Profile, User
from app.services import clock, fmt


def get_profile(db: Session, user: User) -> Profile | None:
    return db.scalar(select(Profile).where(Profile.user_id == user.id))


def active_focus_notes(db: Session, user: User) -> list[FocusNote]:
    return list(db.scalars(select(FocusNote).where(FocusNote.user_id == user.id, FocusNote.active)
                           .order_by(FocusNote.id)))


def own_activities(db: Session, user: User) -> list[OwnActivity]:
    return list(db.scalars(select(OwnActivity).where(OwnActivity.user_id == user.id)
                           .order_by(OwnActivity.id)))


def schedule_text(schedule: dict[str, Any]) -> str:
    """Weekly {"type":"weekly","days":["Mon"],"time":"18:00"} or once {"type":"once","date":"2026-12-20"}."""
    time = f" {schedule['time']}" if schedule.get("time") else ""
    if schedule.get("type") == "once":
        day = dt.date.fromisoformat(schedule["date"])
        return f"Once · {fmt.wd_long(day)} {fmt.day_month(day)}{time}"
    names = [fmt.WEEKDAYS_LONG[fmt.WEEKDAYS.index(d)] for d in schedule.get("days", [])]
    joined = " and ".join([", ".join(names[:-1]), names[-1]] if len(names) > 1 else names)
    return f"Every {joined}{time}"


def profile_view(db: Session, user: User) -> dict[str, Any]:
    p = get_profile(db, user)
    constraints = [c for c in (p.constraints if p else []) if isinstance(c, str)]
    return {
        "name": user.display_name,
        "statement": p.statement if p else "",
        "parsed": [{"label": i["label"]} for i in (p.items if p else []) if isinstance(i, dict) and "label" in i],
        "focusNotes": [
            {"id": str(n.id), "kind": n.kind, "text": n.text, "since": fmt.day_month(n.since), "effect": n.effect}
            for n in active_focus_notes(db, user)
        ],
        "constraints": ", ".join(constraints) or "No injuries.",
        "ownActivities": [
            {"id": str(a.id), "title": a.title, "when": schedule_text(a.schedule), "minutes": a.minutes,
             "intensity": a.intensity.capitalize(), "loads": fmt.sentence_case(", ".join(a.loads))}
            for a in own_activities(db, user)
        ],
    }


def availability_view(db: Session, user: User) -> dict[str, Any]:
    p = get_profile(db, user)
    avail = p.availability if p else {}
    days = [{"day": d, "on": bool(avail.get(d, {}).get("on", False)), "slot": avail.get(d, {}).get("slot", "")}
            for d in fmt.WEEKDAYS]
    garmin = db.scalar(select(Integration).where(Integration.user_id == user.id, Integration.kind == "garmin"))
    today = clock.today()
    devices = []
    for dev in (garmin.data.get("devices", []) if garmin else []):
        status = "Not synced yet"
        if dev.get("last_sync"):
            seen = clock.local(dt.datetime.fromisoformat(dev["last_sync"]))
            status = f"Synced {fmt.clock(seen)}" if seen.date() == today else f"Synced {fmt.wd(seen.date())} {fmt.clock(seen)}"
        devices.append({"name": dev["name"], "role": dev.get("role", ""), "status": status})
    return {"days": days, "devices": devices}

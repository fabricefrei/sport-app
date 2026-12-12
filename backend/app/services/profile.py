"""Profile, focus notes, own activities and availability, as the frontend shows them."""
import datetime as dt
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import FocusNote, Integration, OwnActivity, Profile, User
from app.services import clock, fmt
from app.services.plan import NotFound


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


def set_availability(db: Session, user: User, days: list[tuple[str, bool]]) -> dict[str, Any]:
    """Switch days on or off. A day's slot (e.g. 'After work · 60 min') is kept; only `on` changes."""
    p = get_profile(db, user)
    if p is None:
        p = Profile(user_id=user.id)
        db.add(p)
    avail = {k: dict(v) for k, v in (p.availability or {}).items()}
    for day, on in days:
        avail[day] = {**avail.get(day, {"slot": "", "minutes": 0}), "on": on}
    p.availability = avail
    db.commit()
    return availability_view(db, user)


def drop_focus_note(db: Session, user: User, note_id: str) -> dict[str, Any]:
    """Dropped notes stay in the table (history) but no longer shape the plan."""
    n = db.scalar(select(FocusNote).where(FocusNote.user_id == user.id, FocusNote.id == int(note_id),
                                          FocusNote.active)) if note_id.isdigit() else None
    if n is None:
        raise NotFound(note_id)
    n.active = False
    db.commit()
    return profile_view(db, user)


def remove_own_activity(db: Session, user: User, activity_id: str) -> dict[str, Any]:
    a = db.scalar(select(OwnActivity).where(OwnActivity.user_id == user.id, OwnActivity.id == int(activity_id))
                  ) if activity_id.isdigit() else None
    if a is None:
        raise NotFound(activity_id)
    db.delete(a)
    db.commit()
    return profile_view(db, user)


def activity_fields(data: dict[str, Any]) -> dict[str, Any]:
    """Request body (title, repeat, day, time, minutes, intensity, loads) as OwnActivity columns."""
    day = fmt.WEEKDAYS[[d[:3] for d in fmt.WEEKDAYS_LONG].index(data["day"][:3])]
    schedule: dict[str, Any]
    if data["repeat"] == "once":
        today = clock.today()
        date = today + dt.timedelta(days=(fmt.WEEKDAYS.index(day) - today.weekday()) % 7)
        schedule = {"type": "once", "date": date.isoformat()}
    else:
        schedule = {"type": "weekly", "days": [day]}
    if data.get("time"):
        schedule["time"] = data["time"]
    return {"title": data["title"].strip(), "schedule": schedule, "minutes": data["minutes"],
            "intensity": data["intensity"], "loads": [x.strip().lower() for x in data.get("loads", []) if x.strip()]}


def add_own_activity(db: Session, user: User, fields: dict[str, Any]) -> dict[str, Any]:
    db.add(OwnActivity(user_id=user.id, **fields))
    db.commit()
    return profile_view(db, user)


def proposal_items(fields: dict[str, Any]) -> list[dict[str, str]]:
    """What the coach understood, as label/value rows for the confirm card."""
    items: list[dict[str, str]] = []
    if fields.get("goal"):
        items.append({"label": "Goal", "value": fields["goal"]})
    if fields.get("priorities"):
        items.append({"label": "Priorities", "value": ", ".join(fields["priorities"])})
    if fields.get("constraints"):
        items.append({"label": "Constraints", "value": ", ".join(fields["constraints"])})
    if fields.get("availability"):
        parts = [f"{a['day'].capitalize()} " + (f"{a['minutes']} min" if a.get("minutes") else "free")
                 if a["on"] else f"{a['day'].capitalize()} off" for a in fields["availability"]]
        items.append({"label": "Time", "value": ", ".join(parts)})
    for n in fields.get("focus_notes", []):
        items.append({"label": "Complaint" if n["kind"] == "complaint" else "Focus", "value": n["text"]})
    return items


def apply_profile_fields(db: Session, user: User, fields: dict[str, Any]) -> None:
    """Save a confirmed profile proposal (the update_profile tool's fields). Focus notes are added, never replaced."""
    p = get_profile(db, user)
    if p is None:
        p = Profile(user_id=user.id)
        db.add(p)
    if fields.get("goal"):
        p.statement = fields["goal"]
    if fields.get("priorities") is not None:
        p.items = [{"label": x} for x in fields["priorities"]]
    if fields.get("constraints") is not None:
        p.constraints = list(fields["constraints"])
    if fields.get("availability"):
        avail = {k: dict(v) for k, v in (p.availability or {}).items()}
        for a in fields["availability"]:
            day = a["day"].capitalize()
            old = avail.get(day, {"slot": "", "minutes": 0})
            minutes = a.get("minutes")
            avail[day] = {**old, "on": a["on"], **({"minutes": minutes, "slot": f"{minutes} min"} if minutes else {})}
        p.availability = avail
    for n in fields.get("focus_notes", []):
        db.add(FocusNote(user_id=user.id, kind=n["kind"], text=n["text"], since=clock.today(), effect=""))
    db.commit()

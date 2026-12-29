"""Profile, focus notes, own activities and availability, as the frontend shows them."""
import datetime as dt
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import FocusNote, Gym, GymMissingEquipment, Integration, Metric, OwnActivity, Profile, User
from app.services import clock, fmt
from app.services.plan import NotFound


def get_profile(db: Session, user: User) -> Profile | None:
    return db.scalar(select(Profile).where(Profile.user_id == user.id))


def own_profile(db: Session, user: User) -> Profile:
    """The profile, made if there is none yet."""
    p = get_profile(db, user)
    if p is None:
        p = Profile(user_id=user.id, statement="", items=[], constraints=[], availability={}, muscle_targets=[], about={})
        db.add(p)
    return p


def touch(db: Session, user: User) -> Profile:
    """Mark the profile as changed now: a plan made before that is shown as out of date. Only for what a plan is made
    from and only when it really changed; gyms have their own rule (`gyms.fit`)."""
    p = own_profile(db, user)
    p.changed_at = clock.now()
    return p


def _planned_from(p: Profile) -> tuple[Any, ...]:
    """What a plan is made from, to see whether saving a form changed any of it."""
    days = {d: int(v.get("minutes") or 0) for d, v in (p.availability or {}).items() if v.get("on")}
    return (p.statement or "").strip(), p.items, p.constraints, days, p.about


def active_focus_notes(db: Session, user: User) -> list[FocusNote]:
    return list(db.scalars(select(FocusNote).where(FocusNote.user_id == user.id, FocusNote.active)
                           .order_by(FocusNote.id)))


def own_activities(db: Session, user: User) -> list[OwnActivity]:
    """All of them, except one planned for a single date that was deleted there (services/delete_planned.py)."""
    return [a for a in db.scalars(select(OwnActivity).where(OwnActivity.user_id == user.id).order_by(OwnActivity.id))
            if not ((s := a.schedule or {}).get("type") == "once" and s.get("date") in s.get("skip", []))]


def days_off(db: Session, user: User) -> dict[dt.date, str]:
    """The days the user marked as off (services/by_hand.py): date -> "nothing" or "stretch"."""
    p = get_profile(db, user)
    out = {}
    for e in (p.days_off or []) if p else []:
        day, last = dt.date.fromisoformat(e["from"]), dt.date.fromisoformat(e["to"])
        while day <= last:
            out[day] = e["allow"]
            day += dt.timedelta(days=1)
    return out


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
    from app.services.approach import card as approach_card  # late: approach reads profiles through this module

    p = get_profile(db, user)
    constraints = [c for c in (p.constraints if p else []) if isinstance(c, str)]
    avail = (p.availability if p else {}) or {}
    return {
        "name": user.display_name,
        # enough to plan from: a goal in the user's words and at least one training day
        "setupDone": bool(p and p.statement.strip() and any(v.get("on") for v in avail.values())),
        "statement": p.statement if p else "",
        "parsed": [{"label": i["label"]} for i in (p.items if p else []) if isinstance(i, dict) and "label" in i],
        # the weekly structure agreed with the coach, or null
        "approach": approach_card(p.approach) if p and p.approach else None,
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
    days = [{"day": d, "on": bool(avail.get(d, {}).get("on", False)), "slot": avail.get(d, {}).get("slot", ""),
             "minutes": int(avail.get(d, {}).get("minutes") or 0)} for d in fmt.WEEKDAYS]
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


def set_availability(db: Session, user: User, days: list[tuple[str, bool, int | None]]) -> dict[str, Any]:
    """Switch days on or off and, if the user wants one, set an upper limit for each. 0 minutes = no limit:
    the coach picks the length from training logic. Omitted minutes keep the day's limit."""
    p = own_profile(db, user)
    was = _planned_from(p)
    avail = {k: dict(v) for k, v in (p.availability or {}).items()}
    for day, on, minutes in days:
        old = avail.get(day, {"slot": "", "minutes": 0})
        before = int(old.get("minutes") or 0)
        if minutes is None:
            minutes = before
        slot = old.get("slot", "")
        if minutes != before or (on and not slot) or not minutes:  # a slot text from an older plan is kept while it still fits
            slot = f"{minutes} min" if minutes else ""
        avail[day] = {**old, "on": on, "minutes": minutes, "slot": slot}
    p.availability = avail
    if _planned_from(p) != was:
        touch(db, user)
    db.commit()
    return availability_view(db, user)


def set_statement(db: Session, user: User, statement: str) -> dict[str, Any]:
    """The goal in the user's own words, typed into the form. What the coach understood of an older text, and the
    approach agreed for it, are dropped: the coach suggests them again for the new text."""
    p = own_profile(db, user)
    if statement.strip() != (p.statement or "").strip():
        touch(db, user)
        p.items = []
        p.approach = None  # agreed for the old text: the coach suggests a new one for this one
        p.statement_at = clock.now()
    p.statement = statement.strip()
    db.commit()
    return profile_view(db, user)


def add_focus_note(db: Session, user: User, kind: str, text: str) -> dict[str, Any]:
    db.add(FocusNote(user_id=user.id, kind=kind, text=text.strip(), since=clock.today(), effect=""))
    touch(db, user)
    db.commit()
    return profile_view(db, user)


def drop_focus_note(db: Session, user: User, note_id: str) -> dict[str, Any]:
    """Dropped notes stay in the table (history) but no longer shape the plan."""
    n = db.scalar(select(FocusNote).where(FocusNote.user_id == user.id, FocusNote.id == int(note_id),
                                          FocusNote.active)) if note_id.isdigit() else None
    if n is None:
        raise NotFound(note_id)
    n.active = False
    touch(db, user)
    db.commit()
    return profile_view(db, user)


def remove_own_activity(db: Session, user: User, activity_id: str) -> dict[str, Any]:
    a = db.scalar(select(OwnActivity).where(OwnActivity.user_id == user.id, OwnActivity.id == int(activity_id))
                  ) if activity_id.isdigit() else None
    if a is None:
        raise NotFound(activity_id)
    db.delete(a)
    touch(db, user)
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
    touch(db, user)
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
        # The days to train, each with its limit if there is one; days off are named only in a partial change.
        on = [a["day"].capitalize() + (f" up to {a['minutes']} min" if a.get("minutes") else "")
              for a in fields["availability"] if a["on"]]
        off = [a["day"].capitalize() for a in fields["availability"] if not a["on"]]
        whole_week = len(fields["availability"]) == 7
        parts = ([", ".join(on)] if on else []) + ([f"off: {', '.join(off)}"] if off and not whole_week else [])
        value = "; ".join(parts) or "No training days"
        items.append({"label": "Days", "value": value})
    for n in fields.get("focus_notes", []):
        items.append({"label": "Complaint" if n["kind"] == "complaint" else "Focus", "value": n["text"]})
    for key, text in (fields.get("about") or {}).items():
        if text:
            items.append({"label": ABOUT_LABELS.get(key, key.capitalize()), "value": text})
    if gym := fields.get("gym"):
        value = gym["name"]
        if gym.get("only_equipment") is not None:
            value += ": " + (", ".join(gym["only_equipment"]) or "no equipment")
        elif gym.get("missing_equipment"):
            value += ", without " + ", ".join(gym["missing_equipment"])
        items.append({"label": "Where", "value": value})
    for a in fields.get("own_activities") or []:
        f = tool_activity_fields(a)
        items.append({"label": "Fixed activity",
                      "value": f"{f['title']}, {schedule_text(f['schedule'])}, {f['minutes']} min, {f['intensity']}"})
    if fields.get("ftp_w"):
        items.append({"label": "FTP", "value": f"{fields['ftp_w']} W"})
    return items


# The topics of profiles.about (ai/intake.py), as the confirm card names them.
ABOUT_LABELS = {"experience": "Experience", "sports": "Sports", "place": "Where", "preferences": "Preferences",
                "health": "Health", "upcoming": "Coming up", "data": "Numbers", "start": "Start"}


def tool_activity_fields(a: dict[str, Any]) -> dict[str, Any]:
    """An own activity from the coach's tools (title, schedule once/weekly, date or weekday, ...) as OwnActivity columns."""
    schedule = ({"type": "once", "date": str(a["date"])} if a["schedule"] == "once"
                else {"type": "weekly", "days": [str(a["weekday"]).capitalize()]})
    return {"title": a["title"].strip(), "schedule": schedule, "minutes": a["minutes"], "intensity": a["intensity"],
            "loads": [x.strip().lower() for x in a.get("loads", []) if x.strip()]}


def _apply_gym(db: Session, user: User, gym: dict[str, Any]) -> None:
    """Add the gym if no gym has this name (it becomes the active one) and set what is missing there."""
    from app.ai.tools import EQUIPMENT
    from app.services import gyms  # late: it reads profiles through this module

    name = gym["name"].strip()
    found, new = db.scalar(select(Gym).where(Gym.user_id == user.id, func.lower(Gym.name) == name.lower())), False
    if found is None:
        found = Gym(user_id=user.id, name=name, note="", active=False)
        db.add(found)
        db.flush()
        new = True
    if gym.get("only_equipment") is not None:
        missing = [e for e in EQUIPMENT if e not in gym["only_equipment"]]
    else:
        missing = list(gym.get("missing_equipment") or [])
    have = {m.item: m for m in db.scalars(select(GymMissingEquipment).where(GymMissingEquipment.gym_id == found.id))}
    for item in gym.get("only_equipment") or []:  # it is there after all
        if item in have:
            db.delete(have[item])
    for item in missing:
        if item not in have:
            db.add(GymMissingEquipment(user_id=user.id, gym_id=found.id, item=item))
    if new:
        gyms.make_active(db, user, found)


def apply_profile_fields(db: Session, user: User, fields: dict[str, Any]) -> None:
    """Save a confirmed profile proposal (the update_profile tool's fields). Focus notes are added, never replaced."""
    p = own_profile(db, user)
    was = _planned_from(p)
    if fields.get("goal"):
        if fields["goal"].strip() != (p.statement or "").strip():
            p.statement_at = clock.now()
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
            minutes = a.get("minutes")  # None keeps the day's limit, 0 removes it
            avail[day] = {**old, "on": a["on"], **({"minutes": minutes, "slot": f"{minutes} min" if minutes else ""}
                                                   if minutes is not None else {})}
        p.availability = avail
    for n in fields.get("focus_notes", []):
        db.add(FocusNote(user_id=user.id, kind=n["kind"], text=n["text"], since=clock.today(), effect=""))
    if about := {k: v.strip() for k, v in (fields.get("about") or {}).items() if v and v.strip()}:
        p.about = {**(p.about or {}), **about}
    if _planned_from(p) != was or fields.get("focus_notes") or fields.get("own_activities"):
        touch(db, user)
    if fields.get("gym"):
        _apply_gym(db, user, fields["gym"])
    for a in fields.get("own_activities") or []:
        db.add(OwnActivity(user_id=user.id, **tool_activity_fields(a)))
    if fields.get("ftp_w"):
        today = clock.today()
        m = db.scalar(select(Metric).where(Metric.user_id == user.id, Metric.metric == "ftp", Metric.measured_on == today))
        if m is None:
            db.add(Metric(user_id=user.id, metric="ftp", value=float(fields["ftp_w"]), measured_on=today, source="manual"))
        else:
            m.value, m.source = float(fields["ftp_w"]), "manual"
    db.commit()

import datetime as dt
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Activity, CoachMessage, PlannedSession, User
from app.services import clock, fmt


def detail_text(a: Activity) -> str:
    """'8.9 km · 47:12 · HR 148' for distance activities, '56 min · 17 sets · 5.1 t' otherwise."""
    m = a.metrics
    seconds = m.get("duration_s", a.minutes * 60)
    if a.distance_km is not None:
        parts = [f"{a.distance_km:.1f} km", fmt.duration(seconds)]
        if m.get("avg_power"):
            parts.append(f"{m['avg_power']} W")
        if m.get("avg_hr"):
            parts.append(f"HR {m['avg_hr']}")
        return " · ".join(parts)
    parts = [f"{a.minutes} min"]
    if m.get("sets"):
        parts.append(f"{m['sets']} sets")
    if m.get("volume_kg"):
        parts.append(fmt.tonnes(m["volume_kg"]))
    return " · ".join(parts)


def source_text(a: Activity) -> str:
    return "App" if a.source == "manual" else a.metrics.get("device") or a.source.capitalize()


def weeks_view(db: Session, user: User) -> list[dict[str, Any]]:
    this_monday = clock.monday(clock.today())
    out = []
    for label, start in (("This week", this_monday), ("Last week", this_monday - dt.timedelta(weeks=1))):
        lo, hi = clock.at(start, 0), clock.at(start + dt.timedelta(days=7), 0)
        acts = list(db.scalars(select(Activity).where(Activity.user_id == user.id, Activity.start >= lo,
                                                      Activity.start < hi).order_by(Activity.start.desc())))
        sessions = {s.id: s for s in db.scalars(select(PlannedSession).where(
            PlannedSession.id.in_([a.matched_session_id for a in acts if a.matched_session_id])))}
        items = []
        for a in acts:
            item: dict[str, Any] = {"kind": a.kind, "title": a.title, "when": fmt.wd(clock.local(a.start).date()),
                                    "detail": detail_text(a), "source": source_text(a),
                                    "matched": a.matched_session_id is not None}
            s = sessions.get(a.matched_session_id) if a.matched_session_id else None
            if s is not None and "steps" in s.content:
                item["href"] = f"#/workout/{s.slug}"
            items.append(item)
        out.append({"label": label, "range": fmt.week_range(start),
                    "total": fmt.hours_minutes(sum(a.minutes for a in acts)), "items": items})
    return out


def latest_payload(db: Session, user: User, kind: str) -> tuple[CoachMessage | None, dict[str, Any]]:
    msg = db.scalar(select(CoachMessage).where(
        CoachMessage.user_id == user.id, CoachMessage.payload["kind"].astext == kind
    ).order_by(CoachMessage.id.desc()).limit(1))
    return msg, (msg.payload if msg and msg.payload else {})


def proposal_view(db: Session, user: User) -> dict[str, Any]:
    """The coach's latest proposal for an own activity; an empty one when there is none."""
    msg, payload = latest_payload(db, user, "activity_proposal")
    return {"intro": msg.text if msg else "", "changes": payload.get("changes", [])}

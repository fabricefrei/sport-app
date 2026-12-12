"""Plan week, session detail, session result and workout detail."""
import datetime as dt
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Activity, Exercise, Gym, PlannedSession, PlanWeek, SessionResult, User
from app.services import clock, fmt


class NotFound(Exception):
    pass


def find_session(db: Session, user: User, slug: str) -> PlannedSession:
    s = db.scalar(select(PlannedSession).where(PlannedSession.user_id == user.id, PlannedSession.slug == slug))
    if s is None:
        raise NotFound(slug)
    return s


def week_sessions(db: Session, user: User, start: dt.date) -> list[PlannedSession]:
    return list(db.scalars(
        select(PlannedSession)
        .where(PlannedSession.user_id == user.id, PlannedSession.date >= start,
               PlannedSession.date < start + dt.timedelta(days=7))
        .order_by(PlannedSession.date, PlannedSession.id)))


def display_status(s: PlannedSession, today: dt.date) -> str:
    return "today" if s.status == "planned" and s.date == today else s.status


def week_view(db: Session, user: User, offset: int = 0) -> dict[str, Any] | list[dict[str, Any]]:
    """offset 0: the full week with its days. Any other offset: a flat list of that week's items."""
    today = clock.today()
    start = clock.monday(today) + dt.timedelta(weeks=offset)
    sessions = week_sessions(db, user, start)
    if offset != 0:
        return [{"day": fmt.wd(s.date), "kind": s.kind, "title": s.title} for s in sessions]
    plan = db.scalar(select(PlanWeek).where(PlanWeek.user_id == user.id, PlanWeek.week_start == start))
    with_result = set(db.scalars(select(SessionResult.session_id).where(
        SessionResult.user_id == user.id, SessionResult.session_id.in_([s.id for s in sessions]))))
    days = []
    for i in range(7):
        day = start + dt.timedelta(days=i)
        entry: dict[str, Any] = {"id": fmt.wd(day).lower(), "day": fmt.wd(day), "date": str(day.day)}
        if day == today:
            entry["today"] = True
        entry["sessions"] = [_session_item(s, today, s.id in with_result) for s in sessions if s.date == day]
        days.append(entry)
    return {"label": fmt.week_range(start), "split": plan.split if plan else "",
            "splitWhy": plan.split_reason if plan else "", "days": days}


def _detail(s: PlannedSession, has_result: bool) -> str | None:
    """Which screen shows this session: the summary ("done"), the session to log, the endurance workout."""
    if s.kind in ("endurance", "other"):
        return "workout" if "steps" in s.content else None
    if s.status == "done":
        return "done" if s.kind == "strength" and has_result else None
    return "session" if s.content.get("exercises") and s.status == "planned" else None


def _session_item(s: PlannedSession, today: dt.date, has_result: bool = False) -> dict[str, Any]:
    item: dict[str, Any] = {"id": s.slug, "kind": s.kind, "title": s.title, "minutes": s.minutes,
                            "status": display_status(s, today)}
    detail = _detail(s, has_result)
    if detail:
        item["detail"] = detail
    for key in ("garmin", "fixed", "note"):
        if s.content.get(key):
            item[key] = s.content[key]
    return item


def _day_line(s: PlannedSession) -> str:
    line = fmt.long_date(s.date)
    return f"{line} · moved from {fmt.wd_long(s.moved_from)}" if s.moved_from else line


def session_view(db: Session, user: User, slug: str) -> dict[str, Any]:
    s = find_session(db, user, slug)
    names = {e.slug: e.name for e in db.scalars(select(Exercise).where(
        Exercise.slug.in_([x["id"] for x in s.content.get("exercises", [])])))}
    exercises = []
    for x in s.content.get("exercises", []):
        entry = dict(x)
        entry["name"] = names.get(x["id"], x.get("name", x["id"]))
        exercises.append(entry)
    out: dict[str, Any] = {"id": s.slug, "kind": s.kind, "title": s.title, "day": _day_line(s), "minutes": s.minutes,
                           "status": s.status}
    if s.gym_id is not None:
        gym = db.scalar(select(Gym).where(Gym.id == s.gym_id, Gym.user_id == user.id))
        if gym:
            out["gym"] = gym.name
    out["summary"] = s.summary
    out["exercises"] = exercises
    return out


def result_view(db: Session, user: User, slug: str) -> dict[str, Any]:
    s = find_session(db, user, slug)
    r = db.scalar(select(SessionResult).where(SessionResult.session_id == s.id, SessionResult.user_id == user.id))
    if r is None:
        raise NotFound(slug)
    when = fmt.long_date(clock.local(r.finished_at).date() if r.finished_at else s.date)
    if s.gym_id is not None:
        gym = db.scalar(select(Gym).where(Gym.id == s.gym_id, Gym.user_id == user.id))
        if gym:
            when += f" · {gym.name}"
    return {
        "when": when,
        "duration": f"{round((r.duration_seconds or 0) / 60)} min",
        "volume": fmt.tonnes(r.volume or 0),
        "highlights": r.highlights, "coachNote": r.coach_note,
    }


def _actual(a: Activity) -> dict[str, Any]:
    m = a.metrics
    stats = []
    if a.distance_km is not None:
        stats.append({"label": "Distance", "value": f"{a.distance_km:.1f} km"})
    stats.append({"label": "Time", "value": fmt.duration(m.get("duration_s", a.minutes * 60))})
    if m.get("avg_hr"):
        stats.append({"label": "Avg heart rate", "value": str(m["avg_hr"])})
    if m.get("zone5_s") is not None:
        stats.append({"label": "Time in zone 5", "value": fmt.duration(m["zone5_s"])})
    return {"hr": m.get("hr", []), "stats": stats, "intervals": m.get("intervals", []), "coach": m.get("coach", "")}


def workout_view(db: Session, user: User, slug: str) -> dict[str, Any]:
    s = find_session(db, user, slug)
    if s.kind not in ("endurance", "other") or "steps" not in s.content:
        raise NotFound(slug)
    c = s.content
    out: dict[str, Any] = {
        "id": s.slug, "sport": s.sport.capitalize(), "title": s.title, "day": fmt.long_date(s.date),
        "status": s.status, "minutes": s.minutes, "device": c.get("device", ""),
        "deviceStatus": c.get("deviceStatus", ""), "summary": s.summary, "steps": c["steps"],
    }
    if c.get("notes"):
        out["notes"] = c["notes"]
    act = db.scalar(select(Activity).where(Activity.matched_session_id == s.id, Activity.user_id == user.id))
    if act is not None:
        out["actual"] = _actual(act)
    return out

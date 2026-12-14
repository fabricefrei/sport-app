"""Plan week, session detail, session result and workout detail."""
import datetime as dt
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Activity, Exercise, Gym, PlannedSession, PlanWeek, Profile, SessionResult, User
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


def week_view(db: Session, user: User, offset: int = 0) -> dict[str, Any]:
    """One week (offset 0 = this week) with its days, the user's own activities as fixed points, and what
    the screen needs to offer planning: is there a plan, is it older than the profile, is a job running."""
    from app.services import coach_ai, planning, programs  # late: they import this module

    today = clock.today()
    start = clock.monday(today) + dt.timedelta(weeks=offset)
    sessions = week_sessions(db, user, start)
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
        stored = [s.title for s in sessions if s.date == day]
        for a in planning.own_on(db, user, day):  # fixed points: shown in every week, never stored or moved
            if any(t.startswith(a["title"]) for t in stored):
                continue
            entry["sessions"].append({
                "id": f"own-{a['id']}", "kind": "other", "title": a["title"], "minutes": a["minutes"], "fixed": True,
                "status": "done" if day < today else "today" if day == today else "planned",
                **({"note": a["time"]} if a["time"] else {})})
        days.append(entry)
    profile = db.scalar(select(Profile).where(Profile.user_id == user.id))
    ends = start + dt.timedelta(days=6)
    return {
        "label": fmt.week_range(start), "offset": offset, "weekStart": start.isoformat(), "split": plan.split if plan else "",
        "splitWhy": plan.split_reason if plan else "", "days": days,
        "planned": plan is not None or bool(sessions),
        # the profile changed after this plan was made (only worth saying for a week that is not over)
        "stale": bool(plan and profile and profile.changed_at and ends >= today and plan.updated_at < profile.changed_at),
        "canPlan": ends >= today and coach_ai.ai_on(db, user) and planning.ready(db, user),
        "setupDone": planning.ready(db, user),
        "setupMissing": planning.missing(db, user),
        # the first planned day after this week ("" when there is none): an empty week before it says when the plan starts
        "planStarts": _plan_starts(db, user, start),
        "job": planning.job_view(db, user),
        # the program block this week belongs to (week n of N, weeks done, change since it started) or None
        "block": programs.block_view(db, user, start),
        # weeks after this one that have a plan: how far the screen lets the user browse ahead
        "ahead": programs.weeks_planned_ahead(db, user),
    }


def _plan_starts(db: Session, user: User, start: dt.date) -> str:
    first = db.scalar(select(PlannedSession.date).where(
        PlannedSession.user_id == user.id, PlannedSession.date >= start + dt.timedelta(days=7))
        .order_by(PlannedSession.date).limit(1))
    return first.isoformat() if first else ""


def _detail(s: PlannedSession, has_result: bool) -> str | None:
    """Which screen shows this session: the summary ("done"), the session to log, the endurance workout."""
    if s.kind in ("endurance", "other"):
        return "workout" if "steps" in s.content else None
    if s.status == "done":
        return "done" if s.kind == "strength" and has_result else "session" if s.content.get("exercises") else None
    return "session" if s.content.get("exercises") and s.status == "planned" else None


def _session_item(s: PlannedSession, today: dt.date, has_result: bool = False) -> dict[str, Any]:
    item: dict[str, Any] = {"id": s.slug, "kind": s.kind, "title": s.title, "minutes": s.minutes,
                            "status": display_status(s, today)}
    detail = _detail(s, has_result)
    if detail:
        item["detail"] = detail
    if s.sport:
        item["sport"] = s.sport
    for key in ("garmin", "fixed", "note"):
        if s.content.get(key):
            item[key] = s.content[key]
    return item


def _day_line(s: PlannedSession) -> str:
    line = fmt.long_date(s.date)
    return f"{line} · moved from {fmt.wd_long(s.moved_from)}" if s.moved_from else line


def session_view(db: Session, user: User, slug: str) -> dict[str, Any]:
    from app.services import planning  # late: it imports this module

    s = find_session(db, user, slug)
    names = {e.slug: e.name for e in db.scalars(select(Exercise).where(
        Exercise.slug.in_([x["id"] for x in s.content.get("exercises", [])])))}
    lifts = planning.last_lifts(db, user) if s.kind == "strength" else {}
    exercises = []
    for x in s.content.get("exercises", []):
        entry = dict(x)
        entry["name"] = names.get(x["id"], x.get("name", x["id"]))
        if "hold" not in x and x.get("sets"):
            entry["targets"] = planning.set_list(x)  # one per set: {"reps", "weight"}
        if s.kind == "strength":
            known = lifts.get(x["id"])
            # what was logged last time, from the log itself; a session being logged right now is not "last time"
            if known and known["session"] != s.id:
                entry["last"] = planning.last_text(known["sets"])
            else:
                entry.setdefault("last", "")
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
        if act.source == "manual":
            out["byHand"] = True  # marked done in the app, no recording: can be taken back
    return out

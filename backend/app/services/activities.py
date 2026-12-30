import datetime as dt
from statistics import median
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.models import Activity, CoachMessage, OwnActivity, PlannedSession, SessionResult, SetLog, User
from app.services import any_day, clock, fmt, sports
from app.services import profile as profile_svc
from app.services.plan import NotFound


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
    parts = [fmt.hours_minutes(a.minutes)]
    if m.get("sets"):
        parts.append(f"{m['sets']} sets")
    if m.get("volume_kg"):
        parts.append(fmt.tonnes(m["volume_kg"]))
    return " · ".join(parts)


def source_text(a: Activity) -> str:
    return "App" if a.source == "manual" else a.metrics.get("device") or a.source.capitalize()


def sport_name(key: str) -> str:
    """"beach_volleyball" -> "Beach volleyball"."""
    return sports.label(key).capitalize()


SUGGEST_WEEKS = 8  # how far back a habit is looked for
SUGGEST_TIMES = 3  # so often on the same weekday, and still going on
SUGGEST_MOST = 4


def suggestions(db: Session, user: User) -> list[dict[str, Any]]:
    """What the user does every week anyway, seen in the recordings: the same sport on the same weekday at least three
    times in eight weeks, the last time within three weeks. Left out: what counted for a planned session and what is
    already a fixed activity on that day. Plain counting, no AI; without recordings the list is empty."""
    today = clock.today()
    this_monday = clock.monday(today)
    since = this_monday - dt.timedelta(weeks=SUGGEST_WEEKS)
    seen: dict[tuple[str, str], dict[dt.date, Activity]] = {}
    for a in db.scalars(select(Activity).where(Activity.user_id == user.id, Activity.source != "manual",
                                               Activity.matched_session_id.is_(None), Activity.kind != "strength",
                                               Activity.start >= clock.at(since, 0)).order_by(Activity.start)):
        day = clock.local(a.start).date()
        name = sport_name(str(a.metrics.get("sport") or "")) or a.title
        slot = seen.setdefault((name, fmt.wd(day)), {})
        if day not in slot or slot[day].minutes < a.minutes:  # one per day: the longest
            slot[day] = a
    have = {(o.title.lower(), d) for o in profile_svc.own_activities(db, user) for d in (o.schedule or {}).get("days", [])}
    out = []
    for (name, wd), days in seen.items():
        last = max(days)
        titles = {a.title.lower() for a in days.values()} | {name.lower()}
        if len(days) < SUGGEST_TIMES or last < today - dt.timedelta(weeks=3) or any((t, wd) in have for t in titles):
            continue
        in_a_row = 1
        while last - dt.timedelta(weeks=in_a_row) in days:
            in_a_row += 1
        long_day = fmt.WEEKDAYS_LONG[fmt.WEEKDAYS.index(wd)]
        starts = [clock.local(a.start) for a in days.values()]
        at = round(median(s.hour * 60 + s.minute for s in starts) / 15) * 15 % 1440
        a = days[last]
        out.append({"title": name, "kind": a.kind, "sport": str(a.metrics.get("sport") or ""), "day": wd,
                    "time": f"{at // 60:02d}:{at % 60:02d}", "times": len(days),
                    "minutes": max(10, round(median(a.minutes for a in days.values()) / 5) * 5),
                    "seen": f"{in_a_row} {long_day}s in a row" if in_a_row >= SUGGEST_TIMES
                    else f"{len(days)} of the last {SUGGEST_WEEKS} {long_day}s"})
    out.sort(key=lambda s: (-s["times"], fmt.WEEKDAYS.index(s["day"])))
    return out[:SUGGEST_MOST]


WEEKS_AT_ONCE = 2


def weeks_view(db: Session, user: User, back: int = 0) -> list[dict[str, Any]]:
    """Two weeks, newest first. `back`: the newer one is that many weeks ago (0 = this and last week). Further back only
    as far as something was done, so the list has an end."""
    from app.services import planning  # late: planning imports this module's neighbours
    this_monday = clock.monday(clock.today())
    out = []
    for n in range(back, back + WEEKS_AT_ONCE):
        start = this_monday - dt.timedelta(weeks=n)
        if n >= WEEKS_AT_ONCE and not db.scalar(select(Activity.id).where(
                Activity.user_id == user.id, Activity.start < clock.at(start + dt.timedelta(days=7), 0)).limit(1)):
            break
        label = {0: "This week", 1: "Last week"}.get(n, f"{n} weeks ago")
        lo, hi = clock.at(start, 0), clock.at(start + dt.timedelta(days=7), 0)
        acts = list(db.scalars(select(Activity).where(Activity.user_id == user.id, Activity.start >= lo,
                                                      Activity.start < hi).order_by(Activity.start.desc())))
        sessions = {s.id: s for s in db.scalars(select(PlannedSession).where(
            PlannedSession.id.in_([a.matched_session_id for a in acts if a.matched_session_id])))}
        logged = set(db.scalars(select(SessionResult.session_id).where(
            SessionResult.user_id == user.id, SessionResult.session_id.in_(list(sessions)))))
        rows: list[tuple[dt.date, dict[str, Any]]] = []
        for a in acts:
            day = clock.local(a.start).date()
            s = sessions.get(a.matched_session_id) if a.matched_session_id else None
            on_top = s is not None and bool((s.content or {}).get("logged"))  # done, but not from the plan
            item: dict[str, Any] = {"kind": a.kind, "title": a.title, "when": fmt.wd(day),
                                    "detail": detail_text(a), "source": source_text(a),
                                    "matched": a.matched_session_id is not None and not on_top, "id": a.id,
                                    "sport": str(a.metrics.get("sport") or "")}
            if s is not None and "steps" in s.content:
                item["href"] = f"#/workout/{s.slug}"
            elif s is not None and s.kind == "strength" and s.id in logged:
                item["href"] = f"#/done/{s.slug}"
            rows.append((day, item))
        # The user's own classes and sports (fixed points) on the days already past count as done, as on the Plan,
        # unless a recording of the same name is there already.
        own_minutes = 0
        for i in range(7):
            day = start + dt.timedelta(days=i)
            if day >= clock.today():
                break
            known = [x for d, item in rows if d == day if (x := sports.known(item["sport"], item["title"]))]
            recorded = {name.lower() for d, item in rows if d == day for name in (item["title"], sport_name(item["sport"]))}
            for o in planning.own_on(db, user, day):
                if o["title"].lower() in recorded or any(sports.alike(sports.find(o["title"]), x) for x in known):
                    continue
                own_minutes += o["minutes"] or 0
                rows.append((day, {"kind": "other", "title": o["title"], "when": fmt.wd(day),
                                   "detail": f"{fmt.hours_minutes(o['minutes'] or 0)} · yours, fixed", "source": "",
                                   "matched": True}))
        rows.sort(key=lambda r: r[0], reverse=True)  # stable: a day keeps its recordings' order
        out.append({"label": label, "range": fmt.week_range(start),
                    "total": fmt.hours_minutes(sum(a.minutes for a in acts) + own_minutes),
                    "items": [item for _, item in rows]})
    return out


LOG_DAYS = 60  # that far back something can be logged


def _begin(day: dt.date, time: str | None, minutes: int) -> dt.datetime:
    """When it was: as said, else in the evening, a long one over the day. Never on the day before, and over by now
    where that is possible."""
    if time:
        hour, minute = map(int, time.split(":"))
    else:
        hour, minute = divmod(18 * 60 if minutes <= 240 else max(0, 17 * 60 - minutes), 60)
    return max(clock.at(day, 0), min(clock.at(day, hour, minute), clock.now() - dt.timedelta(minutes=minutes)))


def log(db: Session, user: User, body: Any) -> dict[str, Any]:
    """What was trained without a watch, also on a past day. An open session of that day or that week it fits is done with it; anything
    else is a workout of its own in that week, done, and counts like the others (owner, 2026-12-26): a session with the
    marks `extra` (on top of the program) and `logged`."""
    from app.services import garmin_sync, training  # late: they import this module's neighbours

    today = clock.today()
    if not today - dt.timedelta(days=LOG_DAYS) <= body.date <= today:
        raise training.Conflict(f"Pick a day of the last {LOG_DAYS} days.")
    title = body.title.strip()
    what = sports.chosen(user, body.sport, title)
    kind, sport = (what["kind"], what["key"]) if what else ("other", "")
    planned = None if kind in ("strength", "other") else next((s for s in db.scalars(select(PlannedSession).where(
        PlannedSession.user_id == user.id, PlannedSession.date == body.date, PlannedSession.kind == kind,
        PlannedSession.status == "planned").order_by(PlannedSession.id))
        if kind == "mobility" or s.sport == sport), None)
    if planned is None or any_day.on(user):  # not on its day: one still open that week
        planned = garmin_sync.open_in_week(db, user, kind, body.date, sport, body.minutes)
    if planned is not None:
        training.workout_done(db, user, planned.slug, body.minutes, body.distanceKm, None, None, day=body.date)
        a = training._app_activity(db, user, planned)
        if a is not None:
            return {"id": a.id, "session": planned.slug, "message": f"Counts as “{planned.title}” in your plan."}
    a = Activity(user_id=user.id, source="manual", kind=kind, title=title, start=_begin(body.date, body.time, body.minutes),
                 minutes=body.minutes, distance_km=body.distanceKm, metrics={
                     "duration_s": body.minutes * 60, "by_hand": True, "sport": sport, "intensity": body.intensity,
                     **({"own_sport": what} if what and sport.startswith(sports.OWN) else {})})
    db.add(a)
    db.flush()
    s = PlannedSession(user_id=user.id, slug=f"log-{a.id}", status="done", kind=kind, sport=sport, title=title, minutes=body.minutes,
                       summary="", content={"extra": True, "logged": True, "intensity": body.intensity})
    training._put_on(db, s, body.date)
    db.add(s)
    db.flush()
    a.matched_session_id = s.id
    db.commit()
    return {"id": a.id, "session": s.slug, "message": f"{title} is in your plan on {fmt.wd(body.date)} {fmt.day_month(body.date)}."}


def remove(db: Session, user: User, activity_id: int) -> None:
    """Delete one thing that was done. Its planned session is open again, unless another recording or logged sets
    still say it was done. A gym session logged in the app goes with its sets. A Garmin recording is remembered as
    removed, so the next import does not bring it back."""
    from app.services import garmin_sync, training  # late: they import this module's neighbours

    a = db.scalar(select(Activity).where(Activity.user_id == user.id, Activity.id == activity_id))
    if a is None:
        raise NotFound(str(activity_id))
    s = db.get(PlannedSession, a.matched_session_id) if a.matched_session_id else None
    if s is not None and a.source == "manual":
        day = clock.local(a.start).date()
        logs = list(db.scalars(select(SetLog).where(SetLog.user_id == user.id, SetLog.session_id == s.id)))
        slugs = {g.exercise_slug for g in logs}
        days = {day} | {clock.local(g.done_at).date() for g in logs}
        db.execute(delete(SetLog).where(SetLog.user_id == user.id, SetLog.session_id == s.id))
        db.execute(delete(SessionResult).where(SessionResult.user_id == user.id, SessionResult.session_id == s.id))
        for d in days:  # what another session of that day says stays
            training._e1rm_of_day(db, user, d, slugs)
    garmin_sync.forget_recording(user, a)
    db.delete(a)
    db.flush()
    if s is not None and (s.content or {}).get("logged"):
        db.delete(s)  # it was in the week only because it was done
    elif s is not None:
        training.open_unless_done(db, s)
    db.commit()


def latest_payload(db: Session, user: User, kind: str) -> tuple[CoachMessage | None, dict[str, Any]]:
    msg = db.scalar(select(CoachMessage).where(
        CoachMessage.user_id == user.id, CoachMessage.payload["kind"].astext == kind
    ).order_by(CoachMessage.id.desc()).limit(1))
    return msg, (msg.payload if msg and msg.payload else {})


def _pending(db: Session, user: User) -> CoachMessage | None:
    msg, payload = latest_payload(db, user, "activity_proposal")
    return msg if msg and payload.get("status", "pending") == "pending" else None


def proposal_view(db: Session, user: User) -> dict[str, Any]:
    """The coach's pending proposal for an own activity; an empty one when there is none."""
    msg = _pending(db, user)
    return {"intro": msg.text if msg else "", "changes": msg.payload.get("changes", []) if msg else []}


def propose(db: Session, user: User, fields: dict[str, Any]) -> dict[str, Any]:
    """Confirm-first: the activity is only stored as a pending proposal until the user applies it.
    The list of plan changes is filled by the planner once the AI features exist."""
    for old in db.scalars(select(CoachMessage).where(CoachMessage.user_id == user.id,
                                                     CoachMessage.payload["kind"].astext == "activity_proposal")):
        if old.payload.get("status", "pending") == "pending":
            old.payload = {**old.payload, "status": "declined"}
    db.add(CoachMessage(user_id=user.id, role="coach", payload={
        "kind": "activity_proposal", "status": "pending", "activity": fields, "changes": []},
        text=f"{fields['title']} is a fixed point in your week. Apply it to add it to your plan."))
    db.commit()
    return proposal_view(db, user)


def confirm_proposal(db: Session, user: User) -> dict[str, Any]:
    msg = _pending(db, user)
    if msg is None:
        raise NotFound("proposal")
    undo = None
    if activity := msg.payload.get("activity"):
        own = OwnActivity(user_id=user.id, **activity)
        db.add(own)
        db.flush()
        undo = {"own_activity": own.id}
        profile_svc.touch(db, user)  # the plan was made without it: shown as out of date
    msg.payload = {**msg.payload, "status": "applied", "undo": undo}
    db.commit()
    return profile_svc.profile_view(db, user)


def undo_confirm(db: Session, user: User, undo: dict[str, Any]) -> None:
    own = db.scalar(select(OwnActivity).where(OwnActivity.user_id == user.id, OwnActivity.id == undo["own_activity"]))
    if own is not None:
        db.delete(own)
        profile_svc.touch(db, user)


def decline_proposal(db: Session, user: User) -> dict[str, Any]:
    msg = _pending(db, user)
    if msg is None:
        raise NotFound("proposal")
    msg.payload = {**msg.payload, "status": "declined"}
    db.commit()
    return proposal_view(db, user)

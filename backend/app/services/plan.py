"""Plan week, session detail, session result and workout detail."""
import datetime as dt
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Activity, Exercise, Gym, GymMissingEquipment, PlannedSession, PlanWeek, Profile, SessionResult, SetLog, User
from app.services import any_day, clock, fmt, sports
from app.services.library import lacking, name_at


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
    from app.services import coach_ai, gyms, planning, programs  # late: they import this module
    from app.services.profile import days_off

    today = clock.today()
    start = clock.monday(today) + dt.timedelta(weeks=offset)
    any_day.roll(db, user)
    sessions = week_sessions(db, user, start)
    # Without fixed days the workouts still to do stand on no day: they come as one list, `open`.
    free = [s for s in sorted(sessions, key=any_day.in_order) if any_day.is_free(user, s)]
    plan = db.scalar(select(PlanWeek).where(PlanWeek.user_id == user.id, PlanWeek.week_start == start))
    with_result = set(db.scalars(select(SessionResult.session_id).where(
        SessionResult.user_id == user.id, SessionResult.session_id.in_([s.id for s in sessions]))))
    fits = _fits(db, user, sessions)
    logged = _logged(db, user, sessions)
    off = days_off(db, user)
    days = []
    for i in range(7):
        day = start + dt.timedelta(days=i)
        entry: dict[str, Any] = {"id": fmt.wd(day).lower(), "day": fmt.wd(day), "date": str(day.day),
                                 "iso": day.isoformat()}
        if day == today:
            entry["today"] = True
        if day in off:
            entry["off"] = off[day]  # marked as a day off: "nothing" or "stretch"
        entry["sessions"] = [_session_item(s, today, s.id in with_result) | ({"fit": fits[s.id]} if s.id in fits else {}) | logged.get(s.id, {})
                             | ({"movedTo": fmt.wd(m.date)} if (m := _moved_to(s, sessions)) else {})
                             for s in sessions if s.date == day and s not in free and not (any_day.on(user) and s.status == "skipped")]
        for a in own_left(db, user, day, [s for s in sessions if s.date == day]):
            entry["sessions"].append({
                "id": f"own-{a['id']}", "kind": "other", "title": a["title"], "minutes": a["minutes"], "fixed": True,
                "status": "done" if day < today else "today" if day == today else "planned",
                **({"note": a["time"]} if a["time"] else {})})
        days.append(entry)
    profile = db.scalar(select(Profile).where(Profile.user_id == user.id))
    fit = gyms.fit(db, user, sessions, today) if plan else {"lacks": [], "back": []}
    changed = bool(plan and profile and profile.changed_at and profile.changed_at > plan.updated_at)
    program = programs.active(db, user) if changed else None
    ends = start + dt.timedelta(days=6)
    # One count for every screen (Today's ring, Plan's week): everything planned, stretching and own activities
    # included; a moved session counts once, on the day it moved to.
    counted = [s for d in days for s in d["sessions"] if s["status"] != "skipped"] + [{"status": s.status} for s in free]
    return {
        **({"anyDay": True, "open": [_session_item(s, today) | {"status": "planned", "date": s.date.isoformat()} for s in free],
            # the rough plan the user can change for this week (any_day.set_amounts)
            "amounts": any_day.amounts(db, user, start) if offset >= 0 else []} if any_day.on(user) else {}),
        "count": {"done": sum(s["status"] == "done" for s in counted), "total": len(counted)},
        "label": fmt.week_range(start), "offset": offset, "weekStart": start.isoformat(), "split": plan.split if plan else "",
        "splitWhy": plan.split_reason if plan else "", "days": days,
        "planned": plan is not None or len(sessions) > len(logged),
        # the profile changed after this plan was made (only worth saying for a week that is not over), or the gym lacks
        # what an open session of it uses (`lacks`) or has again what the program wanted (`back`)
        "stale": ends >= today and (changed or bool(fit["lacks"] or fit["back"])),
        **fit,
        # planning again only fills the week from the program there is: for a new goal, note or activity that changes
        # nothing, so the screen leads to the coach, who can change the program
        "askCoach": ends >= today and program is not None and not programs.outdated(db, user, program),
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
        # weeks before this one, back to the first with a workout: how far Training swipes back
        "behind": _weeks_behind(db, user, today),
    }


def still_fits(db: Session, user: User) -> None:
    profile = db.scalar(select(Profile).where(Profile.user_id == user.id))
    if profile is not None:
        profile.changed_at = None
        db.commit()


def _moved_to(s: PlannedSession, sessions: list[PlannedSession]) -> PlannedSession | None:
    """The session a moved one became (same week, moved from its day, same title at the start)."""
    if s.status != "skipped":
        return None
    return next((m for m in sessions if m.moved_from == s.date and m.title.startswith(s.title)), None)


def _fits(db: Session, user: User, sessions: list[PlannedSession]) -> dict[int, str]:
    """How a finished session compares with its plan, for a small mark on the week: "as planned", "shorter" or
    "longer". Endurance: the recorded minutes against the planned ones (within 20 % is as planned, the band
    training calendars use); gym: the logged sets against the planned ones. Nothing without data to compare."""
    done = {s.id: s for s in sessions if s.status == "done" and not s.content.get("logged")}
    if not done:
        return {}
    out: dict[int, str] = {}
    for a in db.scalars(select(Activity).where(Activity.user_id == user.id,
                                               Activity.matched_session_id.in_(list(done)))):
        s = done[a.matched_session_id]
        if s.kind == "endurance" and s.minutes and a.minutes:
            share = a.minutes / s.minutes
            out[s.id] = "as planned" if 0.8 <= share <= 1.2 else "shorter" if share < 0.8 else "longer"
    logged: dict[int, int] = {}
    for sid in db.scalars(select(SetLog.session_id).where(SetLog.user_id == user.id, SetLog.session_id.in_(list(done)))):
        logged[sid] = logged.get(sid, 0) + 1
    for sid, n in logged.items():
        s = done[sid]
        planned = sum(int(x.get("sets") or 0) for x in s.content.get("exercises") or [])
        if s.kind == "strength" and planned:
            out[sid] = "as planned" if n >= 0.8 * planned else "shorter"
    return out


def _logged(db: Session, user: User, sessions: list[PlannedSession]) -> dict[int, dict[str, Any]]:
    """What the user logged by hand on top of the plan (activities.log), with what the window behind its row shows."""
    ids = {s.id: s for s in sessions if s.content.get("logged")}
    acts = db.scalars(select(Activity).where(Activity.user_id == user.id, Activity.matched_session_id.in_(list(ids)))) if ids else []
    of = {a.matched_session_id: a for a in acts}
    return {i: {"logged": True, "intensity": s.content.get("intensity", "")}
            | ({"activityId": a.id, "minutes": a.minutes, "distanceKm": a.distance_km, "recorded": a.source != "manual"} if (a := of.get(i)) else {})
            for i, s in ids.items()}


def own_left(db: Session, user: User, day: dt.date, sessions: list[PlannedSession]) -> list[dict[str, Any]]:
    """The user's fixed activities of a day (shown in every week, never stored or moved) without those that `sessions`,
    everything stored on that day, already holds: planned under that name, or logged as the same sport."""
    from app.services import planning  # late: it imports this module

    stored = [s.title.lower() for s in sessions]
    done = [sports.known(s.sport, s.title) for s in sessions if s.content.get("logged")]
    return [a for a in planning.own_on(db, user, day)
            if not any(t.startswith(a["title"].lower()) for t in stored)
            and not any(sports.alike(sports.find(a["title"]), d) for d in done)]


def _weeks_behind(db: Session, user: User, today: dt.date) -> int:
    first = db.scalar(select(func.min(PlannedSession.date)).where(PlannedSession.user_id == user.id))
    return max(0, (clock.monday(today) - clock.monday(first)).days // 7) if first else 0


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
    for key in ("garmin", "fixed", "note", "extra"):  # extra: on top of the program
        if s.content.get(key):
            item[key] = s.content[key]
    return item


def _day_line(s: PlannedSession, user: User) -> str:
    if any_day.on(user):
        return fmt.long_date(s.date) if s.status == "done" else ""
    from app.services.planning import planned_on  # late: it imports this module

    line = fmt.long_date(s.date)
    return f"{line} · moved from {fmt.wd_long(was)}" if (was := planned_on(s)) != s.date else line


def session_view(db: Session, user: User, slug: str) -> dict[str, Any]:
    from app.services import by_hand, importance, planning  # late: they import this module

    s = find_session(db, user, slug)
    library = {e.slug: e for e in db.scalars(select(Exercise).where(
        Exercise.slug.in_([x["id"] for x in s.content.get("exercises", [])])))}
    names = {k: e.name for k, e in library.items()}
    lifts = planning.last_lifts(db, user) if s.kind == "strength" else {}
    rated = importance.levels(db, user)
    missing = set(db.scalars(select(GymMissingEquipment.item).where(GymMissingEquipment.gym_id == s.gym_id))) if s.gym_id else set()
    exercises = []
    for x in s.content.get("exercises", []):
        entry = dict(x)
        if x["id"] in rated:
            entry["importance"] = rated[x["id"]]  # what stays when time is short
        e = library.get(x["id"])
        entry["name"] = name_at(e, x.get("equipment", "")) if e else x.get("name", x["id"])
        if e and x["id"] not in s.content.get("swaps", {}) and (item := lacking(e, missing)):
            entry["lacks"] = item  # at the gym of this session
        if e is not None:
            entry["logging"], entry["sides"], entry["pattern"] = e.logging, e.sides, e.pattern
            if e.logging == "seconds" and "hold" not in x:  # planned with reps and kg before the entry said seconds
                seconds = planning.hold_seconds(e, x.get("seconds"), x.get("reps"))
                entry = {k: v for k, v in entry.items() if k not in ("reps", "weight", "per_set", "first", "bodyweight",
                                                                    "rest", "swaps", "equipment")}
                entry |= {"seconds": seconds, "hold": planning.hold_text(int(x.get("sets") or 1), seconds, None)}
        if "hold" not in x and x.get("sets"):
            entry["targets"] = planning.set_list(x)  # one per set: {"reps", "weight"}
        entry["load"] = planning.load_kind(library.get(x["id"]), x)
        if s.kind == "strength":
            known = lifts.get(x["id"])
            # what was logged last time, from the log itself; a session being logged right now is not "last time"
            if known and known["session"] != s.id:
                entry["last"] = planning.last_text(known["sets"])
            else:
                entry.setdefault("last", "")
        exercises.append(entry)
        entry.pop("lacked", None)  # gyms.fit
        entry.pop("found_in", None)  # programs.refresh_weights
    out: dict[str, Any] = {"id": s.slug, "kind": s.kind, "title": s.title, "day": _day_line(s, user),
                           "date": s.date.isoformat(), "minutes": s.minutes, "status": s.status}
    if s.gym_id is not None:
        gym = db.scalar(select(Gym).where(Gym.id == s.gym_id, Gym.user_id == user.id))
        if gym:
            out["gym"] = gym.name
    out["summary"] = s.summary
    out["exercises"] = exercises
    if s.status == "done" and s.kind == "mobility" and (act := db.scalar(select(Activity.id).where(
            Activity.matched_session_id == s.id, Activity.user_id == user.id).limit(1))):
        out["doneId"] = act  # the activity to correct (edit_done.py)
    if s.content.get("grows"):
        out["unplanned"] = True  # began empty: Stop takes it out of the week
    if by_hand.can_repeat(db, user, s):
        out["everyWeek"] = True  # changed by the user, and the program could take it over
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
        # What Delete on the page takes away: the entry that goes with the sets, never a watch's recording of it.
        # The same one holds the day and the length to correct.
        "activityId": db.scalar(select(Activity.id).where(
            Activity.matched_session_id == s.id, Activity.user_id == user.id, Activity.source == "manual").limit(1)),
    }


RESULT_LABEL = {"reached": "Reached", "close": "Just below", "below": "Below", "missing": "Not found"}
SPORT_WORD = {"run": "Run", "ride": "Ride", "swim": "Swim", "row": "Row", "walk": "Walk", "hike": "Hike", "ski": "Ski"}


def _pace(seconds_per_km: float) -> str:
    s = round(seconds_per_km)
    return f"{s // 60}:{s % 60:02d}"


def _actual(db: Session, user: User, a: Activity, steps: list[dict[str, Any]]) -> dict[str, Any]:
    """What the recording shows, against the plan: numbers, the heart-rate curve, the intervals and the zones."""
    from app.services import endurance, garmin_sync  # late: garmin_sync imports models and settings
    m = a.metrics
    sport = garmin_sync.sport_for(m.get("sport", "")) or ""
    ftp = garmin_sync._latest_metric(db, user, "ftp")
    analysis = endurance.analyse(m, steps, sport=sport, ftp=ftp)

    stats = []
    if a.distance_km is not None:
        stats.append({"label": "Distance", "value": f"{a.distance_km:.1f} km"})
    stats.append({"label": "Time", "value": fmt.duration(m.get("duration_s", a.minutes * 60))})
    secs = m.get("duration_s")
    if sport in ("run", "walk", "hike") and a.distance_km and secs:
        stats.append({"label": "Avg pace", "value": f"{_pace(secs / a.distance_km)} /km"})
    if m.get("avg_hr"):
        stats.append({"label": "Avg heart rate", "value": str(m["avg_hr"])})
    if m.get("max_hr"):
        stats.append({"label": "Max heart rate", "value": str(m["max_hr"])})
    if m.get("avg_power"):
        stats.append({"label": "Avg power", "value": f"{m['avg_power']} W"})
    if m.get("normalized_power"):
        stats.append({"label": "Normalized power", "value": f"{m['normalized_power']} W"})
    if m.get("tss") is not None:
        stats.append({"label": "Load (TSS)", "value": fmt.number(m["tss"])})
    elif m.get("hr_load") is not None:
        stats.append({"label": "Load (TRIMP)", "value": fmt.number(m["hr_load"])})
    if m.get("hr_drift_pct") is not None and not analysis.get("intervals"):  # drift says something on steady work only
        stats.append({"label": "Heart-rate drift", "value": f"{m['hr_drift_pct']:+.1f} %"})
    if m.get("elevation_gain_m"):
        stats.append({"label": "Climbing", "value": f"{m['elevation_gain_m']} m"})
    if m.get("zone5_s") is not None:
        stats.append({"label": "Time in zone 5", "value": fmt.duration(m["zone5_s"])})

    out: dict[str, Any] = {"stats": stats, "coach": m.get("coach", ""), "hr": [], "intervals": []}
    curve = m.get("curve") or {}
    if curve.get("hr"):
        out["hr"] = curve["hr"]
        out["stepS"] = curve.get("step_s", 10)
    chosen = m.get("own_sport") or sports.get(m.get("sport")) or {}  # from the list, also football in place of the run
    out["sport"] = SPORT_WORD.get(sport) or chosen.get("name", "")

    rows = analysis.get("intervals", [])
    use_power = analysis.get("signal") == "power" or any(r.get("avg_power") for r in rows) and sport == "ride"
    out["intervalMain"] = "Power" if use_power else "Pace /km" if sport in ("run", "walk", "hike") else "Speed"
    for r in rows:
        main = (f"{r['avg_power']} W" if use_power and r.get("avg_power") else
                _pace(r["pace_s_km"]) if r.get("pace_s_km") else
                f"{r['avg_speed_kmh']} km/h" if r.get("avg_speed_kmh") else "–")
        found = r.get("result") != "missing"
        out["intervals"].append({
            "label": f"{r['n']} · {fmt.duration(r['duration_s']) if found else str(r['planned_min']) + ' min'}",
            "main": main if found else "–",
            "hr": (f"{r['avg_hr']} / {r['max_hr']}" if r.get("avg_hr") else "–"),
            "result": r.get("result", ""), "resultLabel": RESULT_LABEL.get(r.get("result", ""), "–"),
            "zone": r["zone_planned"],
            **({"startMin": r["start_min"], "durationMin": round(r["duration_s"] / 60, 2)} if found else {})})
    if out["intervals"] and all(r["main"] == "–" for r in out["intervals"]):
        out["intervalMain"] = ""  # nothing but heart rate recorded: no column for it
    drops = [r["hr_drop_60s"] for r in rows if r.get("hr_drop_60s") is not None]
    if rows:
        source = analysis.get("source", "")
        note = ("Intervals from your laps." if source == "laps" else "Intervals as your phone timed them." if source == "phone" else
                "Intervals found in your " + {"power": "power", "hr": "heart rate", "speed": "speed"}.get(
                    analysis.get("signal", ""), "data") + " (no matching laps)." if source else "")
        if drops:
            note += f" Heart rate fell {round(sum(drops) / len(drops))} bpm on average in the minute after each."
        out["intervalNote"] = note.strip()

    zones = m.get("power_zone_minutes") if use_power and m.get("power_zone_minutes") else m.get("hr_zone_minutes")
    if zones:
        out["zonesBy"] = "power" if zones is m.get("power_zone_minutes") else "heart rate"
        out["zones"] = [{"zone": i, "minutes": zones.get(f"z{i}", 0)} for i in range(1, 6)]
        if zones.get("z6") or zones.get("z7"):
            out["zones"][-1]["minutes"] = round(zones.get("z5", 0) + zones.get("z6", 0) + zones.get("z7", 0), 1)
    return out


def workout_view(db: Session, user: User, slug: str) -> dict[str, Any]:
    from app.services import by_hand  # late: it imports this module

    s = find_session(db, user, slug)
    if s.kind not in ("endurance", "other") or "steps" not in s.content:
        raise NotFound(slug)
    c = s.content
    out: dict[str, Any] = {
        "id": s.slug, "sport": s.sport.capitalize(), "title": s.title, "day": _day_line(s, user),
        "date": s.date.isoformat(),
        "status": s.status, "minutes": s.minutes, "device": c.get("device", ""),
        "deviceStatus": c.get("deviceStatus", ""), "summary": s.summary, "steps": c["steps"],
    }
    if c.get("notes"):
        out["notes"] = c["notes"]
    if by_hand.can_repeat(db, user, s):
        out["everyWeek"] = True
    act = db.scalar(select(Activity).where(Activity.matched_session_id == s.id, Activity.user_id == user.id))
    if act is not None:
        out["doneId"] = act.id  # the activity to correct (edit_done.py)
        out["actual"] = _actual(db, user, act, c["steps"])
        if out["actual"]["sport"] and out["actual"]["sport"] != out["sport"]:
            out["plannedSport"] = out["sport"]  # done as another sport than planned: show what was done
            out["sport"] = out["actual"]["sport"]
        if act.source == "manual":
            out["byHand"] = True  # marked done in the app, no recording: can be taken back
        else:
            out["activityId"] = act.id  # a recording: its page offers Delete
    return out

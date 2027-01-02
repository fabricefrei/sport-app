"""Logging a gym session: sets, swaps, finish, stop. Everything is scoped to the current user."""
import datetime as dt
import re
from types import SimpleNamespace
from typing import Any

from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import Session

from app.models import Activity, Exercise, Gym, GymMissingEquipment, Metric, PlannedSession, PlanWeek, SessionResult, SetLog, User
from app.ai.planner import ToolRejected
from app.services import any_day, body_weight, clock, fmt, strength_progress, supersets
from app.services.library import uses
from app.services.plan import NotFound, find_session, result_view


class Conflict(Exception):
    pass


def planned_exercise(s: PlannedSession, slug: str) -> dict[str, Any]:
    for x in s.content.get("exercises", []):
        if x["id"] == slug:
            return x
    raise NotFound(slug)


def _library_match(db: Session, user: User, name: str) -> Exercise | None:
    """'Hack squat (machine)' finds the library's 'Hack squat'; anything else stays a free name. Never another user's own
    exercise; the user's own one comes first, then what the library offers."""
    plain = re.sub(r"\s*\(.*?\)\s*", " ", name).strip().lower()
    return db.scalar(select(Exercise).where(
        func.lower(Exercise.name) == plain, or_(Exercise.owner_id.is_(None), Exercise.owner_id == user.id))
        .order_by(Exercise.hidden, Exercise.owner_id.is_(None), Exercise.slug).limit(1))


def _swap_for(s: PlannedSession, planned: str) -> dict[str, Any] | None:
    return s.content.get("swaps", {}).get(planned)


def _logs(db: Session, user: User, s: PlannedSession) -> list[SetLog]:
    return list(db.scalars(select(SetLog).where(SetLog.user_id == user.id, SetLog.session_id == s.id)
                           .order_by(SetLog.done_at, SetLog.id)))


def log_view(db: Session, user: User, slug: str) -> dict[str, Any]:
    """What is logged so far, so a reloaded session screen can show it again."""
    s = find_session(db, user, slug)
    return {
        # `exercise` is the planned one the set stands for, `done` the one lifted (null: typed by name in a swap)
        "sets": [{"exercise": log.planned_exercise_slug, "set": log.set_number, "weight": log.weight,
                  "reps": log.reps, "done": log.exercise_slug} for log in _logs(db, user, s)],
        "swaps": {k: v["name"] for k, v in s.content.get("swaps", {}).items()},
        "swapped": _swapped_view(db, user, s),
    }


def _swapped_view(db: Session, user: User, s: PlannedSession) -> dict[str, Any]:
    """What the session screen needs to log the exercise really done: its muscles by id, kg or not (`load` as in the
    session, "free" for one typed by name: a weight is possible, not needed), seconds for a hold, the last weight."""
    swaps = s.content.get("swaps", {})
    if not swaps:
        return {}
    from app.services import planning  # late: it imports this module

    library = {e.slug: e for e in db.scalars(select(Exercise).where(
        Exercise.slug.in_([v["slug"] for v in swaps.values() if v["slug"]])))}
    lifts = planning.last_lifts(db, user)
    out = {}
    for planned, v in swaps.items():
        e = library.get(v["slug"])
        seconds = planning.hold_seconds(e, None, None) if e else None
        load = "free" if e is None else planning.load_kind(e, {"seconds": seconds})
        out[planned] = {"id": e.slug if e else None, "name": v["name"], "load": load, "seconds": seconds,
                        "weight": (lifts.get(v["slug"]) or {}).get("top") or None}
    return out


def log_set(db: Session, user: User, slug: str, exercise: str, set_number: int, weight: float, reps: int) -> dict[str, Any]:
    """One row per (planned exercise, set number): logging it again corrects it."""
    s = find_session(db, user, slug)
    planned_exercise(s, exercise)
    swap = _swap_for(s, exercise)
    log = db.scalar(select(SetLog).where(SetLog.user_id == user.id, SetLog.session_id == s.id,
                                         SetLog.planned_exercise_slug == exercise, SetLog.set_number == set_number))
    if log is None:
        log = SetLog(user_id=user.id, session_id=s.id, planned_exercise_slug=exercise, set_number=set_number)
        db.add(log)
    log.exercise_slug = swap["slug"] if swap else exercise
    log.exercise_name = swap["name"] if swap else None
    if s.status != "done":
        log.done_at = clock.now()  # a correction after the finish keeps the time the set was done
    elif log.done_at is None:
        log.done_at = clock.now()
    log.weight, log.reps = weight, reps
    db.flush()
    _refresh_result(db, user, s)
    db.commit()
    return log_view(db, user, slug)


def delete_set(db: Session, user: User, slug: str, exercise: str, set_number: int) -> dict[str, Any]:
    s = find_session(db, user, slug)
    gone = db.scalars(delete(SetLog).where(SetLog.user_id == user.id, SetLog.session_id == s.id,
                                           SetLog.planned_exercise_slug == exercise, SetLog.set_number == set_number)
                      .returning(SetLog.exercise_slug)).all()
    db.flush()
    _refresh_result(db, user, s, set(gone))
    db.commit()
    return log_view(db, user, slug)


def _refresh_result(db: Session, user: User, s: PlannedSession, before: set[str | None] = frozenset()) -> None:  # type: ignore[assignment]
    """Logged sets corrected after the finish: the summary's numbers, the activity and the estimated max follow.
    `before`: exercises that sets were taken from, which may have none left on that day."""
    if s.status != "done" or s.kind != "strength":
        return
    result = db.scalar(select(SessionResult).where(SessionResult.user_id == user.id, SessionResult.session_id == s.id))
    if result is None:
        return
    logs = _logs(db, user, s)
    day = clock.local(result.finished_at).date() if result.finished_at else s.date  # as on the finish
    body = body_weight.on(db, user, day)
    result.volume = sum(body_weight.load(log.exercise_slug, log.weight, body) * (log.reps or 0) for log in logs)
    result.highlights = _highlights(db, user, s, logs)
    act = _app_activity(db, user, s)
    if act is not None:
        act.metrics = {**(act.metrics or {}), "sets": len(logs), "volume_kg": round(result.volume)}
    _e1rm_of_day(db, user, day, {g.exercise_slug for g in logs} | before)


def _e1rm_of_day(db: Session, user: User, day: dt.date, slugs: set[str | None]) -> None:
    """The estimated max of these exercises on that day, from what is logged now; none left when no set is."""
    names = [f"e1rm:{x}" for x in slugs if x]
    db.execute(delete(Metric).where(Metric.user_id == user.id, Metric.metric.in_(names), Metric.measured_on == day,
                                    Metric.source == "app"))
    db.flush()
    same_day = [r.session_id for r in db.scalars(select(SessionResult).where(
        SessionResult.user_id == user.id, SessionResult.finished_at >= clock.at(day, 0) - dt.timedelta(days=1),
        SessionResult.finished_at < clock.at(day, 0) + dt.timedelta(days=2))) if clock.local(r.finished_at).date() == day]
    logs = list(db.scalars(select(SetLog).where(SetLog.user_id == user.id, SetLog.session_id.in_(same_day),
                                                SetLog.exercise_slug.in_([x for x in slugs if x]))))
    _record_e1rm(db, user, logs, day, body_weight.on(db, user, day))


def corrected(db: Session, user: User, slug: str) -> bool:
    """The user is through with correcting a finished gym session: what was read from it follows. Returns whether the
    coach should decide the next weights again: not when a later session of the same exercises already did."""
    s = find_session(db, user, slug)
    if s.kind != "strength" or not is_finished(db, user, slug):
        raise NotFound(slug)
    logs = _logs(db, user, s)
    mine = {g.exercise_slug for g in logs if g.exercise_slug}
    later = [x for x in db.scalars(select(PlannedSession).join(SetLog, SetLog.session_id == PlannedSession.id).where(
        PlannedSession.user_id == user.id, PlannedSession.id != s.id, SetLog.exercise_slug.in_(mine),
        SetLog.done_at > max(g.done_at for g in logs)).distinct())] if logs else []
    for x in later:  # "2.5 kg since last time"
        if x.status == "done":
            _refresh_result(db, user, x)
    db.commit()
    from app.services import programs
    programs.refresh_weights(db, user, corrected=s.slug)
    return bool(logs) and not later


def move_result(db: Session, user: User, s: PlannedSession, start: dt.datetime, seconds: int) -> None:
    """A finished session took place at another time or took another time (services/edit_done.py): its clock, its sets
    and the estimated max of the day go along."""
    result = db.scalar(select(SessionResult).where(SessionResult.user_id == user.id, SessionResult.session_id == s.id))
    if result is None:
        return
    old_day, moved = clock.local(result.finished_at or result.started_at).date(), start - result.started_at
    result.started_at, result.finished_at = start, start + dt.timedelta(seconds=seconds)
    result.duration_seconds = seconds
    logs = _logs(db, user, s)
    for log in logs:
        log.done_at += moved
    db.flush()
    slugs = {g.exercise_slug for g in logs}
    if s.kind == "strength":
        _refresh_result(db, user, s)
        if old_day != clock.local(result.finished_at).date():
            _e1rm_of_day(db, user, old_day, slugs)


def swap(db: Session, user: User, slug: str, exercise: str, name: str, missing: bool) -> dict[str, Any]:
    """Later sets of this exercise are logged as `name`. With `missing`, the gym loses that equipment."""
    s = find_session(db, user, slug)
    x = planned_exercise(s, exercise)
    match = _library_match(db, user, name)
    swaps = dict(s.content.get("swaps", {}))
    swaps[exercise] = {"name": name, "slug": match.slug if match else None}
    if match is not None and match.slug == exercise:
        del swaps[exercise]  # back to the planned one
    s.content = {**_not_in_program(s.content), "swaps": swaps}
    if is_finished(db, user, slug):  # corrected afterwards: every set of it was the other exercise
        logs = [log for log in _logs(db, user, s) if log.planned_exercise_slug == exercise]
        before = {log.exercise_slug for log in logs}
        done = swaps.get(exercise)
        for log in logs:
            log.exercise_slug = done["slug"] if done else exercise
            log.exercise_name = done["name"] if done else None
        db.flush()
        _refresh_result(db, user, s, before)
    item = x.get("equipment")
    if missing and item and s.gym_id is not None:
        have = db.scalar(select(GymMissingEquipment).where(
            GymMissingEquipment.user_id == user.id, GymMissingEquipment.gym_id == s.gym_id,
            GymMissingEquipment.item == item))
        if have is None:
            db.add(GymMissingEquipment(user_id=user.id, gym_id=s.gym_id, item=item))
    db.commit()
    return log_view(db, user, slug)


def set_gym(db: Session, user: User, slug: str, gym_id: str) -> dict[str, Any]:
    """This one session is at another gym: what that gym lacks decides the swaps offered. The active gym, and with it
    the plan, stays as it is."""
    from app.services import gyms, planning  # late: planning imports this module's neighbours
    from app.services.plan import session_view

    s = find_session(db, user, slug)
    if s.kind != "strength":
        raise NotFound(slug)
    _still_open(db, user, s)
    gym = gyms.find(db, user, gym_id)
    missing = set(db.scalars(select(GymMissingEquipment.item).where(
        GymMissingEquipment.user_id == user.id, GymMissingEquipment.gym_id == gym.id)))
    entries = s.content.get("exercises", [])
    library = {e.slug: e for e in db.scalars(select(Exercise).where(Exercise.slug.in_([x["id"] for x in entries])))}
    s.gym_id = gym.id
    s.content = {**s.content, "exercises": [
        {**x, "swaps": planning.alternatives(db, library[x["id"]], missing),
         **({"equipment": uses(library[x["id"]], missing) or x["equipment"]} if x.get("equipment") else {})} if x["id"] in library else x for x in entries]}
    db.commit()
    return session_view(db, user, slug)


def _name_of(db: Session, log: SetLog, names: dict[str, str]) -> str:
    return log.exercise_name or names.get(log.exercise_slug or log.planned_exercise_slug or "", "Exercise")


def _highlights(db: Session, user: User, s: PlannedSession, logs: list[SetLog]) -> list[dict[str, Any]]:
    library = {e.slug: e for e in db.scalars(select(Exercise))}
    names = {slug: e.name for slug, e in library.items()}
    holds = {x["id"] for x in (s.content or {}).get("exercises", []) if x.get("seconds")}

    def timed(log: SetLog) -> bool:  # a swapped exercise counts by what was done, not by what was planned
        if log.exercise_slug != log.planned_exercise_slug and log.exercise_slug in library:
            return library[log.exercise_slug].logging == "seconds"
        return (log.planned_exercise_slug or log.exercise_slug) in holds

    groups: dict[str, list[SetLog]] = {}
    for log in logs:
        groups.setdefault(log.planned_exercise_slug or log.exercise_slug or "", []).append(log)
    out = []
    for group in groups.values():
        group.sort(key=lambda g: g.set_number)
        name = _name_of(db, group[0], names)
        plus = "+" if body_weight.share(group[0].exercise_slug) else ""  # weight added on top of body weight

        def kg(w: float | None) -> str:
            return f"{plus}{fmt.number(w)}" if w or not plus else "body weight"

        weights = {g.weight or 0 for g in group}
        reps = ", ".join(str(g.reps or 0) for g in group)
        if weights == {0}:  # bodyweight or a hold: no "0 kg"
            title = f"{name} {reps} s" if timed(group[0]) else f"{name} × {reps}"
        elif len(weights) == 1:
            title = f"{name} {plus}{fmt.number(group[0].weight or 0)} kg × {reps}"
        else:
            title = f"{name} " + ", ".join(f"{kg(g.weight)} × {g.reps or 0}" for g in group)
        best = max(weights)
        first = group[0]
        same = SetLog.exercise_name == first.exercise_name if first.exercise_name else SetLog.exercise_slug == first.exercise_slug
        before = list(db.scalars(select(SetLog).where(
            SetLog.user_id == user.id, SetLog.session_id != s.id, same, SetLog.done_at < min(g.done_at for g in logs))
            .order_by(SetLog.done_at.desc())))
        up, detail = False, "First time logged"
        if before:
            last = max(b.weight or 0 for b in before if b.session_id == before[0].session_id)
            diff = best - last
            if best == 0 and last == 0:
                detail = "Done again"
            elif diff > 0:
                up, detail = True, f"{fmt.signed(round(diff, 2))} kg since last time"
            elif diff == 0:
                detail = "Same weight as last time"
            else:
                detail = f"{fmt.number(round(-diff, 2))} kg lighter than last time"
        out.append({"up": up, "title": title, "detail": detail,
                    **({"name": name, "now": f"{plus}{fmt.number(best)} kg", "gain": fmt.signed(round(diff, 2))} if up else {})})
    return out


def _put_on(db: Session, s: PlannedSession, day: dt.date) -> None:
    s.date = day
    s.week_id = db.scalar(select(PlanWeek.id).where(PlanWeek.user_id == s.user_id,
                                                    PlanWeek.week_start == clock.monday(day)))


def done_on(db: Session, s: PlannedSession, day: dt.date) -> None:
    """The session is done: it stands on the day it was done, and `moved_from` keeps the day it was planned for."""
    s.status = "done"
    if s.date != day:
        s.moved_from = s.date
        _put_on(db, s, day)


def done_on_another_day(db: Session, s: PlannedSession, day: dt.date) -> None:
    """The user corrected the day a finished session was done on. The day it was planned for stays known; one on top of
    the plan was planned for no day."""
    if not (s.content or {}).get("extra"):
        planned = s.moved_from or s.date
        s.moved_from = planned if planned != day else None
    _put_on(db, s, day)


def open_unless_done(db: Session, s: PlannedSession) -> None:
    """One activity of this session is gone: it is open again, unless another one or logged sets still say it was done."""
    still = db.scalar(select(Activity.id).where(Activity.user_id == s.user_id, Activity.matched_session_id == s.id).limit(1)) \
        or db.scalar(select(SetLog.id).where(SetLog.user_id == s.user_id, SetLog.session_id == s.id).limit(1))
    if not still:
        open_again(db, s)


def open_again(db: Session, s: PlannedSession) -> None:
    """Not done after all: back to the day it was planned for."""
    s.status = "planned"
    if s.moved_from is not None:
        _put_on(db, s, s.moved_from)
        s.moved_from = None


def is_done(db: Session, s: PlannedSession) -> bool:
    return s.status != "planned" or db.scalar(select(Activity.id).where(
        Activity.user_id == s.user_id, Activity.matched_session_id == s.id).limit(1)) is not None


def is_finished(db: Session, user: User, slug: str) -> bool:
    s = find_session(db, user, slug)
    return s.status == "done" and db.scalar(select(SessionResult.id).where(
        SessionResult.user_id == user.id, SessionResult.session_id == s.id)) is not None


def finish(db: Session, user: User, slug: str, duration_seconds: int | None, feel: str | None,
           ended_seconds_ago: int = 0) -> dict[str, Any]:
    """`ended_seconds_ago`: Finish was tapped without a connection and gets through only now."""
    s = find_session(db, user, slug)
    logs = _logs(db, user, s)
    now = clock.now() - dt.timedelta(seconds=ended_seconds_ago)
    seconds = duration_seconds if duration_seconds is not None else s.minutes * 60
    result = db.scalar(select(SessionResult).where(SessionResult.user_id == user.id, SessionResult.session_id == s.id))
    if result is None:
        result = SessionResult(user_id=user.id, session_id=s.id)
        db.add(result)
    result.started_at = now - dt.timedelta(seconds=seconds)
    result.finished_at = now
    result.duration_seconds = seconds
    body = body_weight.on(db, user, now.date())
    result.volume = sum(body_weight.load(log.exercise_slug, log.weight, body) * (log.reps or 0) for log in logs)
    result.highlights = _highlights(db, user, s, logs)
    result.coach_note = ""  # written by the coach once the AI features exist
    if feel is not None:
        result.feel = feel
    if s.status != "done":
        done_on(db, s, clock.local(result.started_at).date())
    _record_activity(db, user, s, result.started_at, seconds, {
        **({"sets": len(logs), "volume_kg": round(result.volume)} if logs else {}), "duration_s": seconds})
    db.flush()
    _e1rm_of_day(db, user, now.date(), {g.exercise_slug for g in logs})  # another session of that day counts too
    db.commit()
    if s.kind == "strength":
        from app.services import programs
        programs.refresh_weights(db, user)  # "find your weight" in later weeks becomes what was just lifted
    return result_view(db, user, slug)


def _app_activity(db: Session, user: User, s: PlannedSession) -> Activity | None:
    return db.scalar(select(Activity).where(Activity.user_id == user.id, Activity.source == "manual",
                                            Activity.matched_session_id == s.id))


def _record_activity(db: Session, user: User, s: PlannedSession, start: dt.datetime, seconds: int,
                     metrics: dict[str, Any], distance_km: float | None = None) -> Activity:
    """What was done in the app shows up under Activities and past workouts, like a recording from a watch."""
    act = _app_activity(db, user, s)
    if act is None:
        act = Activity(user_id=user.id, source="manual", matched_session_id=s.id, kind=s.kind, title=s.title, start=start)
        db.add(act)
    act.kind, act.title, act.start, act.minutes = s.kind, s.title, start, max(1, round(seconds / 60))
    share = {k: v for k, v in (act.metrics or {}).items() if k == "share"}  # the user's choice (health_export.py)
    act.distance_km, act.metrics = distance_km, {**metrics, **share}
    return act


def _record_e1rm(db: Session, user: User, logs: list[SetLog], day: dt.date, body: float | None = None) -> None:
    """Estimated one-rep max per exercise from the best set of the session (Epley: weight x (1 + reps / 30)).
    A description of what was lifted for the exercise chart and the strength tile, not a progression rule.
    Pull-ups, dips and push-ups count the body weight share plus what was added, so only with a body weight:
    the added weight alone says nothing about the lift."""
    best: dict[str, float] = {}
    for g in logs:
        bw_share = body_weight.share(g.exercise_slug)
        if bw_share and not body:
            continue
        weight = body_weight.load(g.exercise_slug, g.weight, body)
        if g.exercise_slug and weight and g.reps:
            value = strength_progress.e1rm(weight, g.reps)
            best[g.exercise_slug] = max(best.get(g.exercise_slug, 0), value)
    for slug, value in best.items():
        name = f"e1rm:{slug}"
        m = db.scalar(select(Metric).where(Metric.user_id == user.id, Metric.metric == name, Metric.measured_on == day))
        if m is None:
            db.add(Metric(user_id=user.id, metric=name, value=round(value, 1), measured_on=day, source="app"))
        else:
            m.value = round(value, 1)


def workout_done(db: Session, user: User, slug: str, minutes: int | None, distance_km: float | None,
                 avg_hr: int | None, feel: str | None, done_seconds_ago: int = 0, day: dt.date | None = None,
                 intervals: list[dict[str, Any]] | None = None) -> None:
    """An endurance or stretching session done without a recording: marked done by hand, with what the user
    knows about it. `done_seconds_ago`: ticked off without a connection, and it gets through only now.
    `day`: the day it was done on when the user said one (activities.log). `intervals`: the hard parts as the phone's
    clock ran them ({at, s}); they stay with the recording of the workout for its analysis (endurance.phone_laps)."""
    s = find_session(db, user, slug)
    if s.kind == "strength":
        raise Conflict("A gym session is finished from its own screen, with the sets you logged.")
    timed = [{"at": i["at"].astimezone(dt.UTC).isoformat(), "s": i["s"]} for i in intervals or []]
    if recording := _recording_of(db, user, s):  # the watch was faster than the phone: its recording says more
        if timed:
            recording.metrics = {**(recording.metrics or {}), "phone_intervals": timed}
            db.commit()
        return
    seconds = (minutes or s.minutes) * 60
    now = clock.now() - dt.timedelta(seconds=done_seconds_ago)
    today = clock.local(now).date()
    if day is None:  # ticked off later: it was done as planned; before its day, or without fixed days: today
        day = today if any_day.on(user) else min(s.date, today)
    start = now - dt.timedelta(seconds=seconds) if day == today else clock.at(day, 18)
    metrics: dict[str, Any] = {"duration_s": seconds, "by_hand": True}
    if avg_hr:
        metrics["avg_hr"] = avg_hr
    if feel:
        metrics["feel"] = feel
    if timed:
        metrics["phone_intervals"] = timed
    _record_activity(db, user, s, start, seconds, metrics, distance_km)
    if s.status != "done":
        done_on(db, s, day)
    db.commit()


def _recording_of(db: Session, user: User, s: PlannedSession) -> Activity | None:
    return db.scalar(select(Activity).where(Activity.user_id == user.id, Activity.matched_session_id == s.id,
                                            Activity.source != "manual").limit(1))


def _recorded(db: Session, user: User, s: PlannedSession) -> bool:
    return _recording_of(db, user, s) is not None


def workout_undo(db: Session, user: User, slug: str) -> None:
    """Take back a by-hand "done". A session with a real recording stays done."""
    s = find_session(db, user, slug)
    act = _app_activity(db, user, s)
    if act is None or _recorded(db, user, s):
        raise Conflict("This session has a recording, so it stays done.")
    db.delete(act)
    open_again(db, s)
    db.commit()


def set_feel(db: Session, user: User, slug: str, feel: str | None) -> dict[str, Any]:
    s = find_session(db, user, slug)
    result = db.scalar(select(SessionResult).where(SessionResult.user_id == user.id, SessionResult.session_id == s.id))
    if result is None:
        raise NotFound(slug)
    result.feel = feel
    db.commit()
    return {"feel": feel}


def stop(db: Session, user: User, slug: str) -> None:
    """Discard a running session: no sets, no result, swaps forgotten; it stays planned. A finished one is kept, and one
    that began empty (by_hand.train_now) goes for good: nobody had planned it."""
    s = find_session(db, user, slug)
    if s.status == "done":
        raise Conflict("Session already finished")
    db.execute(delete(SetLog).where(SetLog.user_id == user.id, SetLog.session_id == s.id))
    db.execute(delete(SessionResult).where(SessionResult.user_id == user.id, SessionResult.session_id == s.id))
    db.execute(delete(Activity).where(Activity.user_id == user.id, Activity.source == "manual",
                                      Activity.matched_session_id == s.id))
    if s.content.get("grows"):
        db.delete(s)
    else:
        s.content = {k: v for k, v in s.content.items() if k != "swaps"}
    db.commit()


# ---- trained without a connection while the plan changed here ------------------------------------------
def keep(db: Session, user: User, slug: str, body: Any) -> None:
    """The phone sends what was trained, but the session is gone or holds other exercises: a new plan took its place
    before this was heard. What was trained counts, so the session is there again as the phone knows it, and the one
    planned instead on that day gives way. A session of that name on the day takes the exercises that were done."""
    s = db.scalar(select(PlannedSession).where(PlannedSession.user_id == user.id, PlannedSession.slug == slug))
    if s is not None and (s.date != body.date or s.kind != body.kind):  # the name went to another session meanwhile
        raise Conflict("The plan changed, and this session is not in it any more.")
    if s is None:
        instead = [x for x in db.scalars(select(PlannedSession).where(
            PlannedSession.user_id == user.id, PlannedSession.date == body.date, PlannedSession.kind == body.kind,
            PlannedSession.status == "planned").order_by(PlannedSession.id)) if not _logs(db, user, x)]
        gym = db.scalar(select(Gym).where(Gym.user_id == user.id, Gym.active)) if body.kind == "strength" else None
        s = PlannedSession(user_id=user.id, slug=slug, date=body.date, kind=body.kind, title=body.title, minutes=body.minutes,
                           sport=body.sport.lower(), gym_id=gym.id if gym else None, status="planned", content={
                               "steps": [st.model_dump() for st in body.steps]} if body.steps else {"exercises": []})
        _put_on(db, s, body.date)
        db.add(s)
        db.flush()
        if instead:
            other = next((x for x in instead if x.title == body.title), instead[0])
            for act in db.scalars(select(Activity).where(Activity.user_id == user.id, Activity.matched_session_id == other.id)):
                act.matched_session_id = s.id  # the watch's recording of this training
            db.flush()
            db.delete(other)
        db.commit()
    if body.exercises and s.status == "planned":
        edit_session(db, user, slug, body.exercises, trained=True)


# ---- changing a planned session before it starts ----------------------------------------------------
def _not_started(db: Session, user: User, s: PlannedSession) -> None:
    if s.status != "planned":
        raise Conflict("This session is not open any more, so it cannot be changed.")
    if db.scalar(select(SetLog.id).where(SetLog.user_id == user.id, SetLog.session_id == s.id).limit(1)):
        raise Conflict("This session has started. Change it in the session itself (Swap exercise).")
    if db.scalar(select(Activity.id).where(Activity.user_id == user.id, Activity.matched_session_id == s.id).limit(1)):
        raise Conflict("This session is already recorded.")


def _still_open(db: Session, user: User, s: PlannedSession) -> None:
    """A gym or stretching session can be changed until it is finished, also while it runs."""
    if s.status != "planned":
        raise Conflict("This session is finished, so its plan cannot be changed any more.")
    if db.scalar(select(Activity.id).where(Activity.user_id == user.id, Activity.matched_session_id == s.id).limit(1)):
        raise Conflict("This session is already recorded.")


def _exercise_name(db: Session, slug: str, names: dict[str, str | None]) -> str:
    return names.get(slug) or db.scalar(select(Exercise.name).where(Exercise.slug == slug)) or slug


def _not_in_program(content: dict[str, Any]) -> dict[str, Any]:
    """Changed again after "Every week" (services/by_hand.py): the program does not know the newest change."""
    return {k: v for k, v in content.items() if k != "in_program"}


def amount(x: dict[str, Any], weight: bool = True) -> list[Any]:
    """What the user can change in an exercise or a step, to compare two versions of it."""
    from app.services import planning  # late: it imports this module's neighbours

    if "zone" in x:
        return [x.get("kind"), x.get("label"), x["minutes"], x["zone"], x.get("target") or ""]
    sets = [] if "hold" in x else [(st["reps"], st["weight"] or None if weight else None) for st in planning.set_list(x)]
    return [x["id"], x.get("sets"), x.get("seconds"), x.get("reps"), sets, x.get("superset")]


def _edited(old: dict[str, Any], key: str, new: list[dict[str, Any]]) -> dict[str, Any]:
    """The content with the user's version of its exercises or steps. `as_planned` keeps the one before the first change:
    changed back to it, the session is the plan's again."""
    content = _not_in_program(old)
    known = "edited" not in old or old.get("in_program")
    was = old[key] if known else old.get("as_planned")
    if was is not None and [amount(x) for x in new] == [amount(x) for x in was]:
        return {k: v for k, v in content.items() if k not in ("edited", "as_planned")} | {key: was}
    return {**content, key: new, "edited": True} | ({"as_planned": was} if was is not None else {})


def edit_session(db: Session, user: User, slug: str, items: list[Any], trained: bool = False,
                 minutes: int | None = None) -> dict[str, Any]:
    """The user's own version of a planned gym or stretching session: exercises in order, with sets, reps or
    seconds and weight. Kept exercises keep the coach's notes; new ones come from the library. The user's
    weights are taken as they are: the safety cap is for weights the AI sets. `trained`: it was done like this already
    (`keep`), so a recording or missing equipment says nothing against it. A finished gym session takes the change as a
    correction of what was done: it is no change of the plan."""
    from app.services import planning  # late: it imports this module's neighbours
    from app.services.plan import session_view

    s = find_session(db, user, slug)
    if s.kind not in ("strength", "mobility"):
        raise NotFound(slug)
    correcting = s.kind == "strength" and is_finished(db, user, slug)
    trained = trained or correcting
    if not trained:
        _still_open(db, user, s)
    # A running session can be changed too: what is already logged stays (its exercise, at least its sets).
    logged: dict[str, int] = {}
    for log in _logs(db, user, s):
        key = log.planned_exercise_slug or ""
        logged[key] = max(logged.get(key, 0), log.set_number or 0)
    ids = [x.id for x in items]
    names = {x["id"]: x.get("name") for x in s.content.get("exercises", [])}
    for done_id, top in logged.items():
        if done_id not in ids:
            raise Conflict(f"{_exercise_name(db, done_id, names)} has logged sets, so it stays in the session.")
        item = next(x for x in items if x.id == done_id)
        count = len(item.per_set) if item.per_set else item.sets
        if count < top:
            raise Conflict(f"{_exercise_name(db, done_id, names)} has {top} logged sets, so it keeps at least {top}.")
    if len(set(ids)) != len(ids):
        raise Conflict("An exercise can only be in a session once. Add a set instead.")
    current = {x["id"]: x for x in s.content.get("exercises", [])}
    new = [i for i in ids if i not in current]
    library = {e.slug: e for e in db.scalars(select(Exercise).where(
        Exercise.slug.in_(new), (Exercise.owner_id.is_(None)) | (Exercise.owner_id == user.id)))} if new else {}
    missing: set[str] = set()
    if s.gym_id is not None and not trained:
        missing = {m.item for m in db.scalars(select(GymMissingEquipment).where(
            GymMissingEquipment.user_id == user.id, GymMissingEquipment.gym_id == s.gym_id))}
    lifts = planning.last_lifts(db, user) if new else {}
    entries = []
    for x in items:
        if x.id in current:
            entry = dict(current[x.id])
        else:
            e = library.get(x.id)
            if e is None or (s.kind == "mobility" and e.kind != "mobility"):
                raise Conflict(f"{x.id} is not an exercise this session can have.")
            spec = SimpleNamespace(sets=x.sets, reps=x.reps or 10, hold_seconds=x.seconds, weight_kg=None,
                                   why=(x.why or "").strip() or "Added by you.")
            try:
                entry = planning.exercise_entry(db, e, spec, lifts, missing, "this gym")
            except ToolRejected as err:
                raise Conflict(str(err)) from err
        entry["sets"] = x.sets
        if "hold" in entry:  # a hold or a stretch: sets of seconds, or sets of reps
            if entry.get("seconds") and x.seconds:
                entry["seconds"] = x.seconds
            elif "reps" in entry and x.reps:
                entry["reps"] = x.reps
            if entry.get("seconds") or entry.get("reps"):
                entry["hold"] = planning.hold_text(entry["sets"], entry.get("seconds"), entry.get("reps"))
        elif x.per_set:  # each set its own reps and weight; an empty weight is bodyweight or found on the day
            sets = [{"reps": st.reps, "weight": st.weight or None} for st in x.per_set]
            entry = planning.with_sets(entry, sets)
            if any(st["weight"] for st in sets):
                entry.pop("first", None)  # the user gave a weight: nothing to find on the day
        else:
            entry.pop("per_set", None)
            if x.reps:
                entry["reps"] = x.reps
            if x.weight:
                entry["weight"] = x.weight
                entry.pop("first", None)  # the user gave the weight: nothing to find on the day
            elif x.id in current:
                entry["weight"] = None  # cleared: bodyweight, or found on the day
        if "superset" in x.model_fields_set:  # an app from before supersets does not know the mark: it stays
            entry["superset"] = x.superset
        entries.append(entry)
    entries = supersets.tidy(entries, s.kind)
    swaps = {k: v for k, v in s.content.get("swaps", {}).items() if k in ids}
    s.content = {**(s.content | {"exercises": entries} if correcting else _edited(s.content, "exercises", entries)), "swaps": swaps}
    if correcting:
        pass  # how long it took is corrected with its day
    elif minutes:
        s.minutes = minutes
    elif s.content.get("grows"):  # filled exercise by exercise (by_hand.train_now)
        s.minutes = max(10, 8 * len(entries))
    db.commit()  # not profile.touch: the user's own change to one session does not make the week stale
    return session_view(db, user, slug)


def edit_workout(db: Session, user: User, slug: str, steps: list[Any]) -> dict[str, Any]:
    """The user's own version of a planned endurance workout: its steps, in order. The time is their sum."""
    from app.services.plan import workout_view

    s = find_session(db, user, slug)
    if s.kind not in ("endurance", "other") or "steps" not in s.content:
        raise NotFound(slug)
    _not_started(db, user, s)
    s.content = _edited(s.content, "steps", [
        {"label": st.label.strip() or {"warmup": "Warm-up", "work": "Main part", "recover": "Recovery",
                                       "cooldown": "Cool-down"}[st.kind],
         "minutes": st.minutes, "zone": st.zone, "target": st.target.strip(), "kind": st.kind} for st in steps])
    s.minutes = sum(st.minutes for st in steps)
    db.commit()
    return workout_view(db, user, slug)

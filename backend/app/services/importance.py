"""What stays when a gym or stretching session gets shorter (the owner, 2026-12-26: the coach decides, not a rule: neck
work is small, but someone with a neck goal needs it). The coach rates every planned exercise once against the user's
goals, complaints and program; "Less time" on the phone (js/utils/shorten.js) and a lost day (short_week.place) go by it
at once, also without a connection. An exercise nobody rated, or the mode without the coach, falls back to their fixed
rules.

Runs after a program is written (planning job) and in the worker pass, best effort. It asks about new exercises only,
and about all of them again when the goal, a focus note, a constraint or the program's goals change."""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import logging
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ai.planner import ToolRejected
from app.ai.tools import tool_defs
from app.models import Exercise, PlannedSession, Profile, User
from app.services import clock, coach_ai
from app.services import profile as profile_svc

log = logging.getLogger(__name__)
BATCH = 80
RETRY_AFTER = dt.timedelta(hours=6)
CONTEXT = ("goal", "goal_written", "today", "priorities", "about", "constraints", "focus_notes", "own_activities", "approach", "program")
RANK = {"key": 2, "normal": 1, "extra": 0}
_last_try: dict[int, dt.datetime] = {}  # user id -> last failed try, so a broken provider is not asked every pass


def levels(db: Session, user: User) -> dict[str, str]:
    """Exercise id -> key, normal or extra, as the coach rated it. Empty in the mode without the coach."""
    p = profile_svc.get_profile(db, user)
    if p is None or not p.importance or not coach_ai.ai_on(db, user):
        return {}
    return p.importance.get("levels") or {}


def _workouts(db: Session, user: User) -> list[dict[str, Any]]:
    """The program's gym and stretching workouts, and planned ones that differ from them (a swap, a changed week)."""
    from app.services import programs

    p = programs.active(db, user)
    found = [(w["title"], [x["exercise"] for x in w.get("exercises") or []]) for w in (programs.all_workouts(p.data) if p else [])]
    found += [(s.title, [x["id"] for x in s.content.get("exercises") or []]) for s in db.scalars(
        select(PlannedSession).where(PlannedSession.user_id == user.id, PlannedSession.date >= clock.today(),
                                     PlannedSession.status == "planned").order_by(PlannedSession.date, PlannedSession.id))]
    out: list[dict[str, Any]] = []
    for title, ids in found:
        if ids and not any(set(ids) <= set(w["exercises"]) for w in out):
            out.append({"workout": title, "exercises": ids})
    return out


def _basis(db: Session, user: User, p: Profile) -> str:
    """Changes when something changes that the rating depends on."""
    from app.services import programs

    program = programs.active(db, user)
    what = [p.statement, p.items, p.constraints, sorted(n.text for n in profile_svc.active_focus_notes(db, user)),
            [g["goal"] for g in program.data.get("goals", [])] if program else []]
    return hashlib.sha256(json.dumps(what, sort_keys=True).encode()).hexdigest()[:16]


def rate(db: Session, user: User, now: dt.datetime | None = None) -> int:
    """Ask the coach about the planned exercises not rated for the goals of today. Returns how many were saved."""
    now = now or clock.now()
    p = profile_svc.get_profile(db, user)
    if p is None or not coach_ai.ai_on(db, user):
        return 0
    basis, workouts = _basis(db, user, p), _workouts(db, user)
    known = (p.importance or {}).get("levels", {}) if (p.importance or {}).get("basis") == basis else {}
    planned = list(dict.fromkeys(i for w in workouts for i in w["exercises"]))
    names = {e.slug: e.name for e in db.scalars(select(Exercise).where(Exercise.slug.in_(planned)))}
    asked = [i for i in planned if i in names and i not in known][:BATCH]
    last = _last_try.get(user.id)
    if not asked or (last is not None and now - last < RETRY_AFTER):
        return 0
    saved: dict[str, str] = {}

    def rate_exercises(a: Any) -> dict[str, Any]:
        got = {x.exercise: x.importance for x in a.exercises}
        if unknown := [i for i in got if i not in asked]:
            raise ToolRejected(f"Not asked for: {', '.join(unknown)}. Use the ids under 'rate' as given.")
        if missing := [i for i in asked if i not in got]:
            raise ToolRejected(f"Not rated: {', '.join(missing)}. Call rate_exercises again with every exercise.")
        if len(got) > 3 and list(got.values()).count("key") > len(got) / 2:
            raise ToolRejected("More than half are key, so nothing could give way. Keep key for what the goals need most.")
        saved.update(got)
        p.importance = {"basis": basis, "levels": {**known, **got}}
        db.commit()
        return {"saved": len(got)}

    from app.ai import planner
    from app.ai.context import build_context
    from app.config import get_settings
    from app.services import coach

    request = json.dumps({"rate": {i: names[i] for i in asked}, "workouts": workouts}, ensure_ascii=False)
    raw = coach.raw_context(db, user)
    context, _ = build_context({k: raw[k] for k in CONTEXT if k in raw})
    try:
        planner.run("importance", planner.UserContext(user.id, "ai", context), request, {"rate_exercises": rate_exercises},
                    coach_ai._recorder(db, user, json.dumps({"context": context, "request": request}, ensure_ascii=False)),
                    provider=coach_ai.make_provider(db, user, get_settings().ai_plan_timeout_seconds),
                    system=planner.load_prompt("importance"), tools=tool_defs(["rate_exercises"]), max_rounds=4,
                    max_invalid_rounds=3, max_tokens=8000, stop_after=frozenset({"rate_exercises"}))
    except (planner.PlannerError, coach_ai.AiError) as e:
        log.warning("rating the exercises of user %s failed: %s", user.id, e)
    if saved:
        _last_try.pop(user.id, None)
    else:
        _last_try[user.id] = now
    return len(saved)


def rate_planned(db: Session, user: User) -> int:
    """`rate`, but never raises: planning and the worker carry on."""
    try:
        return rate(db, user)
    except Exception as e:  # noqa: BLE001 - a side task
        db.rollback()
        log.warning("rating the exercises of user %s failed: %s", user.id, e)
        return 0

"""The coach checks the muscle lists of the exercises a program uses, once per exercise (the library is shared, so
the check also serves later programs and other users). The sources are thin: Everkinetic names one main muscle,
so a squat came without the glutes. Lists hand-checked in data/seed/muscle-overrides.json are never asked about.

Runs after a program is written (planning job) and in the worker pass, best effort: a failure only means the
exercise is asked about again next time. One small AI call for at most BATCH exercises."""
from __future__ import annotations

import datetime as dt
import json
import logging
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ai.planner import ToolRejected
from app.ai.tools import tool_defs
from app.models import Exercise, User
from app.services import clock, coach_ai, library

log = logging.getLogger(__name__)
BATCH = 40
RETRY_AFTER = dt.timedelta(hours=6)
_last_try: dict[int, dt.datetime] = {}  # user id -> last failed try, so a broken provider is not asked every pass


def program_slugs(db: Session, user: User) -> list[str]:
    from app.services import programs

    p = programs.active(db, user)
    if p is None:
        return []
    out: list[str] = []
    for w in programs.all_workouts(p.data):
        for x in w.get("exercises") or []:
            if x["exercise"] not in out:
                out.append(x["exercise"])
    return out


def unchecked(db: Session, slugs: list[str]) -> list[Exercise]:
    if not slugs:
        return []
    rows = db.scalars(select(Exercise).where(Exercise.slug.in_(slugs), Exercise.muscles_checked == "")
                      .order_by(Exercise.slug))
    return list(rows)[:BATCH]


def _request(rows: list[Exercise]) -> str:
    import json

    items = [{"id": e.slug, "name": e.name, "kind": e.kind, "steps": [s[:160] for s in (e.instructions or [])[:2]],
              "primary": e.primary_muscles, "secondary": e.secondary_muscles} for e in rows]
    return "Check the muscle lists of these exercises:\n" + json.dumps(items, ensure_ascii=False)


def check(db: Session, user: User, slugs: list[str], now: dt.datetime | None = None) -> int:
    """Ask the coach about the exercises among `slugs` nobody has checked yet. Returns how many were saved."""
    now = now or clock.now()
    rows = unchecked(db, slugs)
    if not rows or not coach_ai.ai_on(db, user):
        return 0
    last = _last_try.get(user.id)
    if last is not None and now - last < RETRY_AFTER:
        return 0
    asked = {e.slug: e for e in rows}
    saved: list[str] = []

    def check_exercise_muscles(a: Any) -> dict[str, Any]:
        unknown = [x.exercise for x in a.exercises if x.exercise not in asked]
        if unknown:
            raise ToolRejected(f"Not in the request: {', '.join(unknown)}. Use the ids as given.")
        for x in a.exercises:
            if set(x.primary) & set(x.secondary):
                raise ToolRejected(f"{x.exercise}: a muscle is both primary and secondary.")
        for x in a.exercises:
            library.set_muscles(asked[x.exercise], list(dict.fromkeys(x.primary)), list(dict.fromkeys(x.secondary)),
                                "coach")
            saved.append(x.exercise)
        db.commit()
        return {"saved": len(saved)}

    from app.ai import planner
    from app.config import get_settings

    request = _request(rows)
    try:  # no user context: the exercises are all the call needs
        provider = coach_ai.make_provider(db, user, get_settings().ai_plan_timeout_seconds)
        planner.run("muscle_check", planner.UserContext(user.id, "ai", {}), request,
                    {"check_exercise_muscles": check_exercise_muscles}, coach_ai._recorder(db, user, json.dumps({"request": request}, ensure_ascii=False)),
                    provider=provider, system=planner.load_prompt("muscle_check"),
                    tools=tool_defs(["check_exercise_muscles"]), max_rounds=3, max_invalid_rounds=2, max_tokens=8000,
                    stop_after=frozenset({"check_exercise_muscles"}))
    except (planner.PlannerError, coach_ai.AiError) as e:
        _last_try[user.id] = now
        log.warning("muscle check for user %s failed: %s", user.id, e)
        return len(saved)
    except coach_ai.AiError as e:
        _last_try[user.id] = now
        log.warning("muscle check for user %s failed: %s", user.id, e)
        return len(saved)
    if saved:
        _last_try.pop(user.id, None)
    else:
        _last_try[user.id] = now
    return len(saved)


def check_program(db: Session, user: User) -> int:
    """The exercises of the user's active program. Never raises."""
    try:
        return check(db, user, program_slugs(db, user))
    except Exception as e:  # noqa: BLE001 - a side task: planning and the worker carry on
        db.rollback()
        log.warning("muscle check for user %s failed: %s", user.id, e)
        return 0

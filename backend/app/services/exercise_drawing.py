"""The coach writes the pose of an exercise that has no drawing yet, the first time a program uses it (the
library is shared, so the drawing also serves later programs and other users).

Which exercises: Settings › Coach drawings (`users.coach_drawings`). "off": none. "missing" (default): those
without a pose and without an Everkinetic drawing; with the female figure every exercise without a pose
(Everkinetic shows a male athlete only). "all": every exercise without a pose.

Per exercise, no user context, two small AI calls: the coach answers with joint angles (schemas/rig.py checks
them), the server sketches both positions (services/figure_sketch.py), and the coach looks at the sketch and
confirms or corrects the pose once. Only a pose the coach has looked at is saved, so the provider must read
pictures (`Provider.sees_images`: the Anthropic adapter; not the OpenAI-compatible one, where it is unknown):
without that nothing is drawn. The saved pose is marked `by: coach` (no person checked it). A pose in
data/seed/exercise_rigs.json replaces it at the next start.

Runs after a program is written (planning job) and in the worker pass, a few exercises at a time, best effort."""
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
from app.schemas.rig import check_rig
from app.services import clock, coach_ai, figure_sketch
from app.services.muscle_check import program_slugs

log = logging.getLogger(__name__)
BATCH = 6  # one small AI call each; the worker pass picks up the rest
RETRY_AFTER = dt.timedelta(hours=6)
_last_try: dict[int, dt.datetime] = {}  # user id -> last time the provider failed
_gave_up: dict[str, dt.datetime] = {}  # exercise -> last time the coach could not write a valid pose


def missing(db: Session, user: User, slugs: list[str], now: dt.datetime) -> list[Exercise]:
    if not slugs:
        return []
    if user.coach_drawings == "off":
        return []
    query = select(Exercise).where(Exercise.slug.in_(slugs), Exercise.rig.is_(None)).order_by(Exercise.slug)
    if user.body_map != "female" and user.coach_drawings != "all":
        query = query.where(Exercise.everkinetic_id.is_(None))
    return [e for e in db.scalars(query)
            if e.slug not in _gave_up or now - _gave_up[e.slug] >= RETRY_AFTER][:BATCH]


def _request(e: Exercise) -> str:
    steps = [str(s)[:200] for s in (e.how or e.instructions or [])[:4]]
    item = {"id": e.slug, "name": e.name, "kind": e.kind, "equipment": e.equipment or "none", "steps": steps}
    return "Write the pose of this exercise:\n" + json.dumps(item, ensure_ascii=False)


def draw(db: Session, user: User, slugs: list[str], now: dt.datetime | None = None) -> int:
    """Ask the coach for the poses still missing among `slugs`. Returns how many were saved."""
    now = now or clock.now()
    if not coach_ai.ai_on(db, user):
        return 0
    last = _last_try.get(user.id)
    if last is not None and now - last < RETRY_AFTER:
        return 0
    rows = missing(db, user, slugs, now)
    if not rows:
        return 0

    from app.ai import planner
    from app.config import get_settings

    provider = coach_ai.make_provider(db, user, get_settings().ai_plan_timeout_seconds)
    if not provider.sees_images:  # the coach must be able to look at its drawing
        return 0
    system, tools = planner.load_prompt("exercise_pose"), tool_defs(["write_exercise_pose"])

    def ask(e: Exercise, request: str, images: list[bytes] | None = None) -> dict[str, Any] | None:
        """One task: the checked pose the coach wrote for `e`, or None."""
        got: list[dict[str, Any]] = []

        def write_exercise_pose(a: Any) -> dict[str, Any]:
            if a.exercise != e.slug:
                raise ToolRejected(f"The request is about {e.slug}. Use that id.")
            try:
                got.append(check_rig(a.rig.model_dump(by_alias=True, exclude_unset=True)))
            except ValueError as err:
                raise ToolRejected(str(err).splitlines()[0]) from err
            return {"received": e.slug}

        planner.run("exercise_pose", planner.UserContext(user.id, "ai", {}), request,
                    {"write_exercise_pose": write_exercise_pose},
                    coach_ai._recorder(db, user, json.dumps({"request": request, "pictures": len(images or [])},
                                                            ensure_ascii=False)),
                    provider=provider, system=system, tools=tools, max_rounds=3, max_invalid_rounds=2,
                    max_tokens=4000, stop_after=frozenset({"write_exercise_pose"}), images=images)
        return got[-1] if got else None

    saved = 0
    for e in rows:
        try:  # no user context: the exercise is all the calls need
            rig = ask(e, _request(e))
            if rig is not None:  # the second look: the same pose again, or the corrected one
                rig = ask(e, _look_request(e, rig), [figure_sketch.sketch(rig)])
        except planner.PlannerError as err:
            db.rollback()
            if _provider_down(err):  # the provider: stop and wait
                _last_try[user.id] = now
                log.warning("exercise drawing for user %s failed: %s", user.id, err)
                return saved
            _gave_up[e.slug] = now  # this exercise: no valid pose; the others may still work
            log.warning("no pose for %s: %s", e.slug, err)
            continue
        except coach_ai.AiError as err:
            db.rollback()
            _last_try[user.id] = now
            log.warning("exercise drawing for user %s failed: %s", user.id, err)
            return saved
        if rig is None:
            _gave_up[e.slug] = now
            continue
        e.rig = {**rig, "by": "coach"}
        db.commit()
        saved += 1
    return saved


def _provider_down(err: Exception) -> bool:
    return str(err).startswith(("AI provider failed", "AI kept failing"))


def _look_request(e: Exercise, rig: dict[str, Any]) -> str:
    return (_request(e) + "\nSecond look. Your pose was:\n" + json.dumps(rig, ensure_ascii=False)
            + "\nThe picture shows it as a sketch: START on the left, END on the right.")


def draw_program(db: Session, user: User) -> int:
    """The exercises of the user's active program. Never raises."""
    try:
        return draw(db, user, program_slugs(db, user))
    except Exception as e:  # noqa: BLE001 - a side task: planning and the worker carry on
        db.rollback()
        log.warning("exercise drawing for user %s failed: %s", user.id, e)
        return 0

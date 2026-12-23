"""The coach's proposal before any plan: what it understood of the goal and the weekly structure it suggests,
with reasons. The user corrects it in the chat or accepts it; the accepted approach is stored on the profile and
every weekly plan follows it, so a replan does not work the structure out again (cheaper, and steady week to week).

Flow: setup saved -> `propose` (one short AI call, no exercise library) -> a pending `approach_proposal` card in
the coach chat -> corrections go through the chat's `propose_approach` tool -> Apply (or confirm=true) -> `accept`,
then the week is planned in the background.
"""
from __future__ import annotations

import datetime as dt
import json
from typing import Any

from sqlalchemy.orm import Session

from app.models import CoachMessage, User
from app.services import clock, fmt
from app.services import profile as profile_svc

KIND = "approach_proposal"
LABELS = {"strength": "Strength", "endurance": "Endurance", "mobility": "Mobility", "rest": "Rest"}
# Shown in the chat instead of the hidden trigger: the conversation stays readable and the coach knows what happened.
ASK = "I have set my goal and training days. What did you understand, and what do you suggest for my week?"


def _times(n: int, kind: str) -> str:
    if kind == "rest":
        return f"{n} {'day' if n == 1 else 'days'} a week"
    return "once a week" if n == 1 else f"{n}× a week"


def card(data: dict[str, Any]) -> dict[str, Any]:
    """The approach as the chat card and Me › Your goal show it."""
    return {
        "summary": data.get("summary", ""),
        "understood": list(data.get("understood", [])),
        "week": [{"kind": w["kind"], "label": LABELS.get(w["kind"], w["kind"].capitalize()),
                  "times": _times(int(w.get("per_week", 0)), w["kind"]), "minutes": w.get("minutes", ""),
                  "detail": w.get("detail", ""), "why": w.get("why", "")} for w in data.get("week", [])],
        "questions": list(data.get("questions", [])),
        "agreedOn": fmt.day_month(clock.local(dt.datetime.fromisoformat(data["accepted_at"])).date()) if data.get("accepted_at") else "",
    }


def to_context(data: dict[str, Any] | None) -> dict[str, Any]:
    """For every AI call: the agreed structure only (the understood phrases already go out as priorities)."""
    if not data:
        return {}
    agreed = clock.local(dt.datetime.fromisoformat(data["accepted_at"])).date().isoformat() if data.get("accepted_at") else ""
    return {"agreed": agreed,
            "week": [{k: w[k] for k in ("kind", "per_week", "minutes", "detail") if w.get(k) not in (None, "")}
                     for w in data.get("week", [])],
            **({"plans": data["plans"]} if data.get("plans") else {})}


def pending(db: Session, user: User) -> CoachMessage | None:
    from app.services.coach_ai import _pending
    return _pending(db, user, KIND)


def show(db: Session, user: User, args: Any) -> dict[str, Any]:
    """Store a proposal as a pending card (an older one waiting is dropped). Returns the card."""
    from app.services.coach_ai import _decline_pending

    from app.services import sample_plans

    for plan in args.plans:
        sample_plans.find(plan)
    data = args.model_dump(mode="json", exclude={"confirm"})
    _decline_pending(db, user, KIND)
    lines = "; ".join(f"{LABELS.get(w['kind'], w['kind'])} {_times(w['per_week'], w['kind'])}: {w['detail']}"
                      for w in data["week"])
    db.add(CoachMessage(user_id=user.id, role="coach", text=f"Proposed approach: {lines}",
                        payload={"kind": KIND, "status": "pending", "approach": data}))
    db.commit()
    return card(data)


def accept(db: Session, user: User, msg: CoachMessage) -> None:
    """Save the approach the user has seen. Weekly plans follow it from now on."""
    from app.services.planning import muscle_targets

    data = {**msg.payload["approach"], "accepted_at": clock.now().isoformat()}
    p = profile_svc.touch(db, user)  # the existing plan was made without it: shown as out of date
    p.approach = data
    p.items = [{"label": x} for x in data.get("understood", []) if x.strip()]
    p.muscle_targets = muscle_targets(list(data.get("focus_groups", [])))
    msg.payload = {**msg.payload, "status": "applied"}
    db.commit()


def propose(db: Session, user: User) -> dict[str, Any]:
    """One short AI call: the coach reads the goal and days and answers with a proposal card. Nothing is saved
    on the profile until the user accepts."""
    from app.ai.tools import tool_defs
    from app.config import get_settings
    from app.services import coach_ai, planning, sample_plans

    if not coach_ai.ai_on(db, user):
        raise coach_ai.AiOff("The coach is switched off (manual mode).")
    if not planning.ready(db, user):
        raise coach_ai.AiUnavailable("Tell the app your goal and your training days first (Me > Your goal, Your week).")
    p = profile_svc.get_profile(db, user)
    shown: list[dict[str, Any]] = []

    def propose_approach(a: Any) -> dict[str, Any]:
        shown.append(show(db, user, a))
        return {"shown_to_user": True}

    request = json.dumps({
        "task": "Read the user's goal and days (in the context) and answer with one propose_approach call, confirm false.",
        "sample_plans": sample_plans.coach_index(),
        **({"approach_agreed_before": to_context(p.approach)} if p and p.approach else {}),
    }, ensure_ascii=False)
    coach_ai._run(db, user, "approach", request, {"propose_approach": propose_approach}, system=system_prompt("approach"),
                  timeout=get_settings().ai_timeout_seconds, tools=tool_defs(["propose_approach"]), max_rounds=3,
                  max_tokens=6000, stop_after=frozenset({"propose_approach"}))
    if not shown:
        raise coach_ai.AiUnavailable("The coach answered without a suggestion. Try again.")
    # The card goes on the coach's reply; the question before it keeps the chat history in turns.
    db.add(CoachMessage(user_id=user.id, role="user", text=ASK))
    db.add(CoachMessage(user_id=user.id, role="coach", text=shown[-1]["summary"]))
    db.commit()
    return {"from": "claude", "text": shown[-1]["summary"], "approach": shown[-1]}


def system_prompt(name: str) -> str:
    """A prompt with the curated training guidelines after it (both fixed text, so the provider can cache them)."""
    from app.ai import planner
    return planner.load_prompt(name) + "\n\n" + planner.load_prompt("guidelines")

"""AI features on top of ai/planner.py: check-ins, coach chat, connection test, next weights.

The planner never touches the database; the tool handlers here do. Every call is recorded in
`ai_calls`. Manual mode is checked once, in `_run`: no provider is even built there.
"""
import datetime as dt
import json
import logging
import re
import time
from collections.abc import Callable
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.ai import planner
from app.ai.context import build_context
from app.ai.planner import CallRecord, PlannerError, ToolRejected, UserContext
from app.ai.providers import Message, Provider, ProviderError, get_provider
from app.ai.tools import tool_defs
from app.config import get_settings
from app.models import AiCall, Checkin, CoachMessage, Exercise, PlannedSession, SessionResult, User
from app.services import activities as activities_svc
from app.services import clock, fmt
from app.services import coach as coach_svc
from app.services import profile as profile_svc
from app.services.ai_settings import effective_settings
from app.services.training import Conflict, _logs

log = logging.getLogger(__name__)

# ---- safety caps on weights the AI sets ------------------------------------------------------
# The AI decides progression; the app only refuses extreme jumps. Measured against the last weight
# actually logged (or planned, for a check-in):
MAX_JUMP_PCT = 0.10    # a rise of more than 10 % is refused ...
MIN_JUMP_KG = 2.5      # ... but a rise up to 2.5 kg (the smallest plate step) is always fine ...
MAX_JUMP_KG = 10.0     # ... and no rise above 10 kg is ever accepted.
MAX_DROP_PCT = 0.50    # a drop of more than half is refused (deloads and sickness need less than that).
MAX_FROM_ZERO_KG = 10.0  # no previous weight (bodyweight, first time): start at 10 kg at most.


class AiError(Exception):
    status = 502


class AiOff(AiError):
    """Manual mode: AI features are switched off."""
    status = 409


class AiUnavailable(AiError):
    """No provider configured, provider unreachable, or the AI did not deliver a valid result."""
    status = 502


def _num(x: float) -> str:
    return fmt.number(round(x, 2))


def check_weight_jump(last: float | None, new: float) -> None:
    """Raise ToolRejected (the text goes back to the model) when `new` is an extreme jump from `last`."""
    if not last or last <= 0:
        if new > MAX_FROM_ZERO_KG:
            raise ToolRejected(f"{_num(new)} kg is too much without a previous weight; start at {_num(MAX_FROM_ZERO_KG)} kg or less.")
        return
    allowed = min(max(last * MAX_JUMP_PCT, MIN_JUMP_KG), MAX_JUMP_KG)
    if new - last > allowed + 1e-9:
        raise ToolRejected(f"{_num(new)} kg is too big a jump from {_num(last)} kg; "
                           f"at most {_num(last + allowed)} kg (+{_num(allowed)} kg).")
    if new < last * (1 - MAX_DROP_PCT) - 1e-9:
        raise ToolRejected(f"{_num(new)} kg is too big a drop from {_num(last)} kg; at least {_num(last * (1 - MAX_DROP_PCT))} kg.")


# ---- errors the user can read ----------------------------------------------------------------
def clean(text: str, limit: int = 300) -> str:
    """No keys, no stack traces: scrub secrets and long tokens, one line, capped."""
    s = get_settings()
    for secret in (s.anthropic_api_key.get_secret_value(), s.openai_compatible_api_key.get_secret_value()):
        if len(secret) >= 6:
            text = text.replace(secret, "***")
    text = re.sub(r"\b(sk|key|tok)[-_][A-Za-z0-9_\-]{6,}", "***", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text[:limit]


def readable(err: Exception) -> str:
    cause = err.__cause__
    code = getattr(cause, "code", "") if isinstance(cause, ProviderError) else ""
    if code in ("AuthenticationError", "PermissionDeniedError"):
        return "The AI provider rejected the API key. Check it in the server's .env."
    if code in ("APIConnectionError", "APITimeoutError"):
        return "Could not reach the AI provider (no connection or too slow). Try again in a moment."
    if code == "RateLimitError":
        return "The AI provider is rate limiting requests. Try again in a moment."
    return clean(str(err))


# ---- provider, recording, the one mode check -------------------------------------------------
def make_provider(db: Session, user: User, timeout: float) -> Provider:
    """The provider from the user's settings (defaults from .env). Keys come from .env only."""
    eff, s = effective_settings(db, user), get_settings()
    try:
        if eff["provider"] == "anthropic":
            key = s.anthropic_api_key.get_secret_value()
            if not key:
                raise AiUnavailable("No Anthropic API key is set on the server. Add ANTHROPIC_API_KEY to .env and restart.")
            return get_provider("anthropic", eff["model"], None, key, timeout, 1)
        if not eff["base_url"]:
            raise AiUnavailable("No server URL is set for the self-hosted model. Enter it in Settings.")
        if not eff["model"]:
            raise AiUnavailable("No model name is set for the self-hosted model. Enter it in Settings.")
        return get_provider("openai_compatible", eff["model"], eff["base_url"],
                            s.openai_compatible_api_key.get_secret_value() or None, timeout, 1)
    except ProviderError as e:
        raise AiUnavailable(clean(str(e))) from e


def _recorder(db: Session, user: User, summary: str) -> Callable[[CallRecord], None]:
    def record(r: CallRecord) -> None:
        db.add(AiCall(user_id=user.id, provider=r.provider, model=r.model, purpose=r.purpose, tokens_in=r.input_tokens,
                      tokens_out=r.output_tokens, outcome=r.outcome, error=clean(r.error) if r.error else None,
                      sent_summary=summary))
        db.commit()
    return record


def ai_on(db: Session, user: User) -> bool:
    return effective_settings(db, user)["mode"] == "ai"


def _run(db: Session, user: User, purpose: str, request: str, handlers: dict[str, planner.Handler], *, system: str,
         timeout: float, history: list[Message] | None = None, tools: list | None = None, max_rounds: int = 6,
         max_invalid_rounds: int = 3, max_tokens: int = 8000) -> planner.PlannerResult:
    if not ai_on(db, user):
        raise AiOff("AI is switched off (manual mode). Switch it on in Settings to use the coach.")
    provider = make_provider(db, user, timeout)
    ctx, _ = build_context(coach_svc.raw_context(db, user))  # allow-list: no name, no place, no raw streams
    summary = json.dumps({"context": ctx, "request": request}, ensure_ascii=False)
    try:
        return planner.run(purpose, UserContext(user.id, "ai", ctx), request, handlers, _recorder(db, user, summary),
                           provider=provider, system=system, history=history, tools=tools, max_rounds=max_rounds,
                           max_invalid_rounds=max_invalid_rounds, max_tokens=max_tokens)
    except PlannerError as e:
        raise AiUnavailable(readable(e)) from e


# ---- connection test -------------------------------------------------------------------------
def _call_count(db: Session, user: User) -> int:
    return db.scalar(select(func.count()).select_from(AiCall).where(AiCall.user_id == user.id)) or 0


def test_provider(db: Session, user: User) -> dict[str, Any]:
    """One tiny real call. Never raises: failure is `ok: false` with a readable message."""
    if not ai_on(db, user):
        return {"ok": False, "message": "AI is switched off (manual mode), so nothing was tested."}
    started, before = time.monotonic(), _call_count(db, user)
    try:
        _run(db, user, "provider_test", "Reply with the single word: ok", {}, tools=[],
             timeout=get_settings().ai_quick_timeout_seconds, system="You are a connection test. Answer with one short word.",
             max_rounds=1, max_invalid_rounds=1, max_tokens=1024)
    except Exception as e:  # noqa: BLE001 - a test must answer, not 500
        if not isinstance(e, AiError):
            log.exception("provider test failed")
        message = clean(str(e)) if isinstance(e, AiError) else f"Unexpected error: {type(e).__name__}"
        if _call_count(db, user) == before:  # never reached a provider (no key, no URL): still logged
            eff = effective_settings(db, user)
            db.add(AiCall(user_id=user.id, provider=eff["provider"], model=eff["model"], purpose="provider_test",
                          outcome="error", error=message, sent_summary=""))
            db.commit()
        return {"ok": False, "message": message}
    return {"ok": True, "message": f"Reached the server, model answered in {time.monotonic() - started:.1f} s."}


# ---- check-in --------------------------------------------------------------------------------
def _today_session(db: Session, user: User) -> PlannedSession:
    sessions = list(db.scalars(select(PlannedSession).where(
        PlannedSession.user_id == user.id, PlannedSession.date == clock.today(), PlannedSession.status == "planned")
        .order_by(PlannedSession.id)))
    for s in sessions:
        if s.content.get("exercises"):
            return s
    raise Conflict("There is no gym session planned for today to adjust.")


def _names(db: Session, slugs: list[str]) -> dict[str, str]:
    """Exercise names come from the library; session content stores only the slug."""
    return {e.slug: e.name for e in db.scalars(select(Exercise).where(Exercise.slug.in_(slugs)))}


def _exercise_entry(lib: Exercise, pe: Any) -> dict[str, Any]:
    return {"id": lib.slug, "muscles": ", ".join(str(m) for m in lib.muscles).capitalize(),
            "sets": pe.sets, "reps": pe.reps, "weight": pe.weight_kg, "rest": 90, "equipment": "", "last": "",
            "why": pe.why, "swaps": []}


def submit_checkin(db: Session, user: User, option: str, note: str | None) -> dict[str, Any]:
    """The coach adjusts today's session. Nothing is saved unless the adjustment validated."""
    if not ai_on(db, user):
        raise AiOff("Check-ins need the AI coach, which is switched off (manual mode).")
    s = _today_session(db, user)
    original = s.content.get("pre_checkin") or {"exercises": s.content["exercises"], "minutes": s.minutes}
    base = {x["id"]: x for x in original["exercises"]}
    outcome: dict[str, Any] = {}

    def adjust(args: Any) -> dict[str, Any]:
        entries = []
        for pe in args.exercises:
            old = base.get(pe.exercise)
            if old is None:
                lib = db.get(Exercise, pe.exercise)
                if lib is None:
                    raise ToolRejected(f"Unknown exercise {pe.exercise!r}. Use ids from today's session ({', '.join(base)}) "
                                       "or a library slug.")
                entry = _exercise_entry(lib, pe)
            else:
                check_weight_jump(old.get("weight"), pe.weight_kg) if pe.weight_kg is not None else None
                entry = {**old, "sets": pe.sets, "reps": pe.reps, "why": pe.why,
                         "weight": pe.weight_kg if pe.weight_kg is not None else old.get("weight")}
            entries.append(entry)
        outcome.update(args=args, entries=entries)
        return {"saved": True}

    names = _names(db, list(base))
    request = json.dumps({"checkin": option, "note": note or "", "today": {
        "title": s.title, "minutes": original["minutes"],
        "exercises": [{"exercise": x["id"], "name": names.get(x["id"], x["id"]), "sets": x.get("sets"),
                       "reps": x.get("reps"), "weight_kg": x.get("weight"), "last_time": x.get("last", "")} for x in original["exercises"]]}},
        ensure_ascii=False)
    _run(db, user, "checkin", request, {"adjust_today": adjust}, system=planner.load_prompt("checkin"),
         timeout=get_settings().ai_timeout_seconds, tools=tool_defs(["adjust_today"]), max_rounds=4)
    if not outcome:
        raise AiUnavailable("The coach did not return an adjustment, so today's session is unchanged.")
    args = outcome["args"]
    s.content = {**s.content, "exercises": outcome["entries"], "pre_checkin": original,
                 "adjusted": {"option": option, "title": args.title}}
    if args.minutes:
        s.minutes = args.minutes
    result = {"title": args.title, "changes": args.changes, "why": args.why}
    db.add(Checkin(user_id=user.id, date=clock.today(), option=option, result=result))
    db.commit()
    return result


def undo_checkin(db: Session, user: User) -> None:
    """Put today's session back as planned and forget today's check-in."""
    for s in db.scalars(select(PlannedSession).where(PlannedSession.user_id == user.id,
                                                     PlannedSession.date == clock.today())):
        pre = s.content.get("pre_checkin")
        if pre and s.status == "planned":
            s.content = {k: v for k, v in s.content.items() if k not in ("pre_checkin", "adjusted")} | {"exercises": pre["exercises"]}
            s.minutes = pre["minutes"]
    for c in db.scalars(select(Checkin).where(Checkin.user_id == user.id, Checkin.date == clock.today())):
        db.delete(c)
    db.commit()


# ---- coach chat ------------------------------------------------------------------------------
PROPOSAL_KINDS = ("profile_proposal", "activity_proposal")


def _pending(db: Session, user: User, kind: str) -> CoachMessage | None:
    msg, payload = activities_svc.latest_payload(db, user, kind)
    return msg if msg and payload.get("status", "pending") == "pending" else None


def _history(db: Session, user: User) -> tuple[list[Message], str]:
    """The last messages as alternating turns, starting with a user turn. Returns (turns, text to prepend)."""
    rows = list(db.scalars(select(CoachMessage).where(CoachMessage.user_id == user.id, CoachMessage.text != "")
                           .order_by(CoachMessage.id.desc()).limit(12)))[::-1]
    turns: list[Message] = []
    for r in rows:
        role = "user" if r.role == "user" else "assistant"
        if not turns and role == "assistant":
            continue
        if turns and turns[-1].role == role:
            turns[-1].text += "\n" + r.text
        else:
            turns.append(Message(role, text=r.text))
    lead = ""
    if turns and turns[-1].role == "user":
        lead = turns.pop().text + "\n"
    return turns, lead


def _week_plan(db: Session, user: User, start: dt.date | None) -> list[dict[str, Any]]:
    from app.services.plan import week_sessions
    start = start or clock.monday(clock.today())
    return [{"date": s.date.isoformat(), "kind": s.kind, "title": s.title, "minutes": s.minutes, "status": s.status,
             "exercises": [{"exercise": x["id"], "sets": x.get("sets"), "reps": x.get("reps"), "weight_kg": x.get("weight")}
                           for x in s.content.get("exercises", [])]} for s in week_sessions(db, user, start)]


def send_message(db: Session, user: User, text: str) -> dict[str, Any]:
    """Coach chat. Profile and own-activity changes become pending proposals; the user applies them."""
    if not ai_on(db, user):
        raise AiOff("The coach is switched off (manual mode).")
    pending_before = {k: _pending(db, user, k) for k in PROPOSAL_KINDS}
    shown: list[dict[str, Any]] = []  # proposals created in this turn, for the reply

    def raw() -> dict[str, Any]:
        ctx, _ = build_context(coach_svc.raw_context(db, user))
        return ctx

    def get_profile(_: Any) -> dict[str, Any]:
        keys = ("goal", "priorities", "constraints", "availability", "focus_notes", "own_activities", "equipment_missing")
        return {k: v for k, v in raw().items() if k in keys}

    def get_week_plan(a: Any) -> list[dict[str, Any]]:
        return _week_plan(db, user, a.week_start)

    def get_recent_training(a: Any) -> dict[str, Any]:
        return {"sessions": coach_svc.recent_sessions(db, user, a.days), "sets_per_muscle_this_week": raw().get("weekly_sets", {})}

    def update_profile(a: Any) -> dict[str, Any]:
        fields = a.model_dump(mode="json", exclude={"confirm"}, exclude_none=True)
        if a.confirm:
            msg = pending_before["profile_proposal"]
            if msg is None:
                raise ToolRejected("There is no proposal the user has seen yet. Call with confirm=false, show it, and wait for the user.")
            profile_svc.apply_profile_fields(db, user, msg.payload["fields"])
            msg.payload = {**msg.payload, "status": "applied"}
            db.commit()
            return {"saved": True}
        if not fields:
            raise ToolRejected("Nothing to change: give at least one field.")
        for old in db.scalars(select(CoachMessage).where(CoachMessage.user_id == user.id,
                                                         CoachMessage.payload["kind"].astext == "profile_proposal")):
            if old.payload.get("status", "pending") == "pending":
                old.payload = {**old.payload, "status": "declined"}
        items = profile_svc.proposal_items(fields)
        db.add(CoachMessage(user_id=user.id, role="coach", text="Proposed profile change: " + "; ".join(
            f"{i['label']}: {i['value']}" for i in items), payload={
                "kind": "profile_proposal", "status": "pending", "fields": fields, "items": items}))
        db.commit()
        shown.append({"title": "Your profile, if you apply", "items": items})
        return {"saved": False, "shown_to_user": items, "next": "Ask the user to check it and apply it."}

    def add_own_activity(a: Any) -> dict[str, Any]:
        if a.confirm:
            if pending_before["activity_proposal"] is None:
                raise ToolRejected("There is no proposal the user has seen yet. Call with confirm=false, show it, and wait for the user.")
            activities_svc.confirm_proposal(db, user)
            return {"saved": True}
        schedule = ({"type": "once", "date": a.date.isoformat()} if a.schedule == "once"
                    else {"type": "weekly", "days": [a.weekday.capitalize()]})
        fields = {"title": a.title.strip(), "schedule": schedule, "minutes": a.minutes, "intensity": a.intensity,
                  "loads": [x.strip().lower() for x in a.loads if x.strip()]}
        activities_svc.propose(db, user, fields)
        items = [{"label": "Activity", "value": fields["title"]},
                 {"label": "When", "value": profile_svc.schedule_text(schedule)},
                 {"label": "Length", "value": f"{a.minutes} min, {a.intensity}"}]
        if fields["loads"]:
            items.append({"label": "Loads", "value": ", ".join(fields["loads"])})
        shown.append({"title": "Your activity, if you apply", "items": items})
        return {"saved": False, "shown_to_user": items, "next": "Ask the user to check it and apply it."}

    handlers = {"get_profile": get_profile, "get_week_plan": get_week_plan, "get_recent_training": get_recent_training,
                "update_profile": update_profile, "add_own_activity": add_own_activity}
    turns, lead = _history(db, user)
    res = _run(db, user, "coach_chat", lead + text, handlers, system=planner.load_prompt("coach_chat"),
               timeout=get_settings().ai_timeout_seconds, history=turns, max_rounds=6)
    reply_text = res.text.strip() or ("Please check this:" if shown else "Done.")
    db.add(CoachMessage(user_id=user.id, role="user", text=text))
    db.add(CoachMessage(user_id=user.id, role="coach", text=reply_text))
    db.commit()
    out: dict[str, Any] = {"from": "claude", "text": reply_text}
    if shown:
        out["proposal"] = shown[-1]
    return out


def resolve_proposal(db: Session, user: User, apply: bool) -> dict[str, Any]:
    """The Apply / dismiss buttons under a proposal in the chat. Works without the AI."""
    from app.services.plan import NotFound
    msgs = [m for k in PROPOSAL_KINDS if (m := _pending(db, user, k))]
    if not msgs:
        raise NotFound("proposal")
    msg = max(msgs, key=lambda m: m.id)
    if msg.payload["kind"] == "profile_proposal":
        if apply:
            profile_svc.apply_profile_fields(db, user, msg.payload["fields"])
        msg.payload = {**msg.payload, "status": "applied" if apply else "declined"}
        db.commit()
        what = "Your profile is updated."
    elif apply:
        activities_svc.confirm_proposal(db, user)
        what = "Added to your week. I plan around it from now on."
    else:
        activities_svc.decline_proposal(db, user)
        what = ""
    return {"ok": True, "message": f"Done. {what}" if apply else "Okay, nothing was changed."}


# ---- next weights after a finished session -----------------------------------------------------
def next_weights(db: Session, user: User, slug: str) -> None:
    """Best effort, never raises: set next targets and write the coach note. Without AI nothing happens."""
    try:
        if not ai_on(db, user):
            return
        _next_weights(db, user, slug)
    except Exception as e:  # noqa: BLE001 - finishing a session must never fail because of the AI
        db.rollback()
        log.warning("next weights skipped for %s: %s", slug, clean(str(e)))


def next_weights_in_background(user_id: int, slug: str) -> None:
    """Runs after the finish response, in its own database session."""
    from app.db import SessionLocal

    with SessionLocal() as db:
        user = db.get(User, user_id)
        if user is not None:
            next_weights(db, user, slug)


def _next_weights(db: Session, user: User, slug: str) -> None:
    s = db.scalar(select(PlannedSession).where(PlannedSession.user_id == user.id, PlannedSession.slug == slug))
    result = db.scalar(select(SessionResult).where(SessionResult.user_id == user.id, SessionResult.session_id == s.id)) if s else None
    if s is None or result is None or s.kind != "strength":
        return
    logs = _logs(db, user, s)
    swaps = s.content.get("swaps", {})
    done: dict[str, dict[str, Any]] = {}
    names = _names(db, [x["id"] for x in s.content.get("exercises", [])])
    for x in s.content.get("exercises", []):
        mine = [g for g in logs if g.planned_exercise_slug == x["id"]]
        if mine and x["id"] not in swaps:
            done[x["id"]] = {"exercise": x["id"], "name": names.get(x["id"], x["id"]),
                             "planned": {"sets": x.get("sets"), "reps": x.get("reps"), "weight_kg": x.get("weight")},
                             "logged": [{"weight_kg": g.weight, "reps": g.reps} for g in sorted(mine, key=lambda g: g.set_number)]}
    if not done:
        return
    upcoming = list(db.scalars(select(PlannedSession).where(
        PlannedSession.user_id == user.id, PlannedSession.id != s.id, PlannedSession.status == "planned",
        PlannedSession.kind == "strength", PlannedSession.date >= clock.today()).order_by(PlannedSession.date, PlannedSession.id).limit(6)))

    def set_next_weights(a: Any) -> dict[str, Any]:
        if a.exercise not in done:
            raise ToolRejected(f"{a.exercise!r} was not logged in this session. Use one of: {', '.join(done)}.")
        last = max((g["weight_kg"] or 0) for g in done[a.exercise]["logged"])
        check_weight_jump(last, a.weight_kg)
        for nxt in upcoming:
            exercises = nxt.content.get("exercises", [])
            if any(x["id"] == a.exercise for x in exercises):
                nxt.content = {**nxt.content, "exercises": [
                    {**x, "weight": a.weight_kg, "reps": a.reps, "why": a.why} if x["id"] == a.exercise else x for x in exercises]}
                db.commit()
                return {"saved": True, "session": nxt.slug, "date": nxt.date.isoformat()}
        return {"saved": False, "note": "No upcoming planned session contains this exercise."}

    request = json.dumps({
        "task": "A gym session just finished. For each exercise decide the next weight and reps with set_next_weights "
                "(one call per exercise, only for exercises in 'finished'). Then reply with one or two plain sentences "
                "for the user about how the session went and what comes next. Training suggestion, not medical advice.",
        "finished": {"title": s.title, "date": s.date.isoformat(), "feel": result.feel or "", "exercises": list(done.values())},
        "upcoming_sessions": [{"date": n.date.isoformat(), "exercises": [
            {"exercise": x["id"], "sets": x.get("sets"), "reps": x.get("reps"), "weight_kg": x.get("weight")}
            for x in n.content.get("exercises", [])]} for n in upcoming]}, ensure_ascii=False)
    res = _run(db, user, "weights", request, {"set_next_weights": set_next_weights}, system=planner.load_prompt("planner"),
               timeout=get_settings().ai_quick_timeout_seconds, tools=tool_defs(["set_next_weights"]), max_rounds=4,
               max_invalid_rounds=2, max_tokens=4000)
    result.coach_note = res.text.strip()[:500]
    db.commit()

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
from app.models import Activity, AiCall, Checkin, CoachMessage, Exercise, PlannedSession, SessionResult, User
from app.services import activities as activities_svc
from app.services import any_day, body_weight, clock, fmt, supersets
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
                      tokens_out=r.output_tokens, cache_read_tokens=r.cache_read_tokens,
                      cache_write_tokens=r.cache_write_tokens, outcome=r.outcome, error=clean(r.error) if r.error else None,
                      sent_summary=summary))
        db.commit()
    return record


def ai_on(db: Session, user: User) -> bool:
    return effective_settings(db, user)["mode"] == "ai"


def _run(db: Session, user: User, purpose: str, request: str, handlers: dict[str, planner.Handler], *, system: str,
         timeout: float, history: list[Message] | None = None, tools: list | None = None, max_rounds: int = 6,
         max_invalid_rounds: int = 3, max_tokens: int = 8000,
         stop_after: frozenset[str] = frozenset(),
         stop_when: Callable[[], bool] | None = None) -> planner.PlannerResult:
    if not ai_on(db, user):
        raise AiOff("AI is switched off (manual mode). Switch it on in Settings to use the coach.")
    provider = make_provider(db, user, timeout)
    ctx, _ = build_context(coach_svc.raw_context(db, user))  # allow-list: no name, no place, no raw streams
    summary = json.dumps({"context": ctx, "request": request}, ensure_ascii=False)
    try:
        return planner.run(purpose, UserContext(user.id, "ai", ctx), request, handlers, _recorder(db, user, summary),
                           provider=provider, system=system, history=history, tools=tools, max_rounds=max_rounds,
                           max_invalid_rounds=max_invalid_rounds, max_tokens=max_tokens, stop_after=stop_after, stop_when=stop_when)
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
    return {"ok": True, "message": f"Reached the server, {effective_settings(db, user)['model']} answered in {time.monotonic() - started:.1f} s."}


# ---- check-in --------------------------------------------------------------------------------
_KIND_ORDER = {"strength": 0, "endurance": 1, "mobility": 2}


def _today_session(db: Session, user: User) -> PlannedSession:
    """Today's planned session a check-in adjusts: the gym session first, then endurance, then stretching."""
    sessions = [s for s in db.scalars(select(PlannedSession).where(
        PlannedSession.user_id == user.id, PlannedSession.date == clock.today(), PlannedSession.status == "planned")
        .order_by(PlannedSession.id)) if s.content.get("exercises") or s.content.get("steps")]
    if not sessions:
        raise Conflict("There is no session planned for today to adjust.")
    return min(sessions, key=lambda s: (_KIND_ORDER.get(s.kind, 3), s.id))


def _names(db: Session, slugs: list[str]) -> dict[str, str]:
    """Exercise names come from the library; session content stores only the slug."""
    return {e.slug: e.name for e in db.scalars(select(Exercise).where(Exercise.slug.in_(slugs)))}


def submit_checkin(db: Session, user: User, option: str, note: str | None) -> dict[str, Any]:
    """The coach adjusts today's session. Nothing is saved unless the adjustment validated."""
    from app.services import planning  # late: it imports this module

    if not ai_on(db, user):
        raise AiOff("Check-ins need the AI coach, which is switched off (manual mode).")
    s = _today_session(db, user)
    key = "exercises" if s.content.get("exercises") else "steps"
    original = s.content.get("pre_checkin") or {key: s.content[key], "minutes": s.minutes}
    base = {x["id"]: x for x in original.get("exercises", [])}
    outcome: dict[str, Any] = {}

    def adjust(args: Any) -> dict[str, Any]:
        if key == "steps":
            if not args.steps:
                raise ToolRejected("Today's session is an endurance session: give the adjusted 'steps', not 'exercises'.")
            outcome.update(args=args, content=planning.endurance_steps(args.steps),
                           minutes=sum(st.minutes for st in args.steps))
            return {"saved": True}
        if not args.exercises:
            raise ToolRejected("Today's session has exercises: give the adjusted 'exercises', not 'steps'.")
        entries, lifts = [], None
        for pe in args.exercises:
            old = base.get(pe.exercise)
            if old is None:  # an exercise that was not in today's plan: checked like in a new plan
                lib = db.get(Exercise, pe.exercise)
                if lib is None or lib.owner_id not in (None, user.id):
                    raise ToolRejected(f"Unknown exercise {pe.exercise!r}. Use ids from today's session ({', '.join(base)}) "
                                       "or a library id.")
                lifts = planning.last_lifts(db, user) if lifts is None else lifts
                gym, missing = planning._missing_equipment(db, user)
                entry = planning.exercise_entry(db, lib, pe, lifts, missing, gym.name if gym else "the gym")
            elif "hold" in old or pe.hold_seconds:
                entry = {k: v for k, v in old.items() if k not in ("seconds", "reps")} | {
                    "sets": pe.sets, "hold": planning.hold_text(pe.sets, pe.hold_seconds, pe.reps), "why": pe.why,
                    **({"seconds": pe.hold_seconds} if pe.hold_seconds else {"reps": pe.reps})}
            else:
                if pe.reps is None:
                    raise ToolRejected(f"{pe.exercise}: give 'reps'.")
                weight = old.get("weight")
                if weight is not None and pe.weight_kg is not None:
                    check_weight_jump(weight, pe.weight_kg)
                    weight = pe.weight_kg
                entry = {**old, "sets": pe.sets, "reps": pe.reps, "why": pe.why, "weight": weight}
                if pe.per_set:  # per-set weights only where the plan has a weight
                    entry = planning.with_sets(entry, [
                        {"reps": st.reps, "weight": st.weight_kg if st.weight_kg is not None and weight is not None
                         else weight} for st in pe.per_set])
                else:
                    entry.pop("per_set", None)
            entries.append({**entry, "superset": pe.superset})
        outcome.update(args=args, content=supersets.tidy(entries, s.kind), minutes=args.minutes)
        return {"saved": True}

    names = _names(db, list(base))
    today: dict[str, Any] = {"kind": s.kind, "title": s.title, "minutes": original["minutes"]}
    if key == "steps":
        today |= {"sport": s.sport, "steps": [{"kind": x.get("kind", "work"), "label": x.get("label", ""),
                                               "zone": x.get("zone"), "minutes": x.get("minutes"),
                                               "target": x.get("target", "")} for x in original["steps"]]}
    else:
        today["exercises"] = [
            {"exercise": x["id"], "name": names.get(x["id"], x["id"]), "sets": x.get("sets"),
             **({"hold_seconds": x["seconds"]} if x.get("seconds") else {"reps": x.get("reps")}),
             **({"weight_kg": x["weight"]} if x.get("weight") is not None else {}), **planning.per_set_out(x),
             **supersets.mark(x)}
            for x in original["exercises"]]
    request = json.dumps({"checkin": option, "note": note or "", "today": today}, ensure_ascii=False)
    _run(db, user, "checkin", request, {"adjust_today": adjust}, system=planner.load_prompt("checkin"),
         timeout=get_settings().ai_timeout_seconds, tools=tool_defs(["adjust_today"]), max_rounds=4)
    if not outcome:
        raise AiUnavailable("The coach did not return an adjustment, so today's session is unchanged.")
    args = outcome["args"]
    s.content = {**s.content, key: outcome["content"], "pre_checkin": original,
                 "adjusted": {"option": option, "title": args.title}}
    if outcome["minutes"]:
        s.minutes = outcome["minutes"]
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
            s.content = {k: v for k, v in s.content.items() if k not in ("pre_checkin", "adjusted")} | {
                k: v for k, v in pre.items() if k in ("exercises", "steps")}
            s.minutes = pre["minutes"]
    for c in db.scalars(select(Checkin).where(Checkin.user_id == user.id, Checkin.date == clock.today())):
        db.delete(c)
    db.commit()


# ---- coach chat ------------------------------------------------------------------------------
PROPOSAL_KINDS = ("profile_proposal", "activity_proposal", "plan_proposal", "approach_proposal", "program_proposal")
PLANNING_NOW = ("Agreed. I am writing your program along these lines now; your week shows on Today and Plan in a minute "
                "or two, the whole program under Me, Your program.")
PROGRAM_SAVED = "Your program is saved. The rest of this week follows it, and so does every week until the review."
PROGRAM_SAVED_NEXT = ("Your program is saved. This week stays as we changed it for once; from next week on every week "
                      "follows the program until the review.")


def _program_saved(db: Session, user: User) -> str:
    from app.services import programs
    this_week = clock.monday(clock.today()) in programs.agreed_weeks(db, user)
    return PROGRAM_SAVED_NEXT if this_week else PROGRAM_SAVED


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


def _week_plan(db: Session, user: User, start: dt.date | None) -> dict[str, Any]:
    """One week for the coach: the sessions with their content, plus the user's fixed own activities per day."""
    from app.services import planning
    from app.services.plan import week_sessions

    any_day.roll(db, user)
    start = start or clock.monday(clock.today())
    days = [start + dt.timedelta(days=i) for i in range(7)]
    return {"week_start": start.isoformat(),
            "sessions": [planning._session_brief(s) | {"why": s.summary}
                         | ({"status": "missed"} if s.status == "planned" and s.date < clock.today() else {})
                         for s in week_sessions(db, user, start)],
            "own_activities": [{"date": d.isoformat(), "title": a["title"], "minutes": a["minutes"],
                                "intensity": a["intensity"]} for d in days for a in planning.own_on(db, user, d)]}


def _decline_pending(db: Session, user: User, kind: str) -> None:
    for old in db.scalars(select(CoachMessage).where(CoachMessage.user_id == user.id,
                                                     CoachMessage.payload["kind"].astext == kind)):
        if old.payload.get("status", "pending") == "pending":
            old.payload = {**old.payload, "status": "declined"}


def _apply_plan(db: Session, user: User, msg: CoachMessage) -> dict[str, Any]:
    """Save a plan proposal the user has seen. It is checked again: days may have passed since it was shown."""
    from app.ai.tools import ToolArgumentError, validate_args
    from app.services import planning

    try:
        # two fields the tool had until 2026-12-23: a card shown before may still carry them
        old = {k: v for k, v in msg.payload["args"].items() if k not in ("understood", "focus_groups")}
        args = validate_args("propose_week_plan", old)
        rows = planning.check_plan(db, user, args, clock.today())
    except (ToolArgumentError, ToolRejected) as e:
        raise ToolRejected(f"That plan no longer fits ({clean(str(e), 200)}). Ask the coach for a new one.") from e
    today = clock.today()
    before = planning.snapshot(db, user, args.week_start, sorted({d.date for d in args.days if d.date >= today}))
    out = planning.save_plan(db, user, args, rows, today)
    msg.payload = {**msg.payload, "status": "applied", "undo": before}
    db.commit()
    return out


def pending_proposals(db: Session, user: User) -> dict[str, CoachMessage | None]:
    return {k: _pending(db, user, k) for k in PROPOSAL_KINDS}


def chat_tools(db: Session, user: User, pending_before: dict[str, CoachMessage | None],
               shown: list[dict[str, Any]], mcp: bool = False) -> dict[str, planner.Handler]:
    """The tools of the coach chat, also served by the MCP server: one set of handlers for both.

    `pending_before` are the proposals that existed before this turn (only those can be confirmed);
    `shown` collects the proposals made in this turn."""
    from app.services import planning, short_week  # late: they import this module

    def raw() -> dict[str, Any]:
        ctx, _ = build_context(coach_svc.raw_context(db, user))
        return ctx

    def get_profile(_: Any) -> dict[str, Any]:
        keys = ("goal", "priorities", "constraints", "availability", "training_days", "focus_notes", "own_activities", "equipment_missing",
                "body_weight", "about")
        return {k: v for k, v in raw().items() if k in keys}

    def get_intake(_: Any) -> dict[str, Any]:
        from app.ai.intake import intake
        from app.models import Gym
        gyms = len(list(db.scalars(select(Gym.id).where(Gym.user_id == user.id))))
        return intake(raw(), gyms) | {"approach_agreed": bool(raw().get("approach")),
                                      "program": bool(raw().get("program"))}

    def get_week_plan(a: Any) -> list[dict[str, Any]]:
        return _week_plan(db, user, a.week_start)

    def get_recent_training(a: Any) -> dict[str, Any]:
        return {"sessions": coach_svc.recent_sessions(db, user, a.days),
                "recorded_workouts": coach_svc.recent_activities(db, user, a.days),
                "endurance_trends": raw().get("endurance_trends", {}),
                "sets_per_muscle_this_week": raw().get("weekly_sets", {}),
                # the targets in Progress › Sets this week: in range from min to max (min = the plan's sets)
                "set_targets_this_week": raw().get("weekly_set_targets", []),
                "last_logged_sets": {slug: {"date": v["date"].isoformat(),
                                            "sets": planning.last_text(v["sets"], body_weight.share(slug) > 0)}
                                     for slug, v in planning.last_lifts(db, user).items()}}

    def search_exercises(a: Any) -> list[dict[str, Any]]:
        from app.services.exercises import search
        return [{"id": r["id"], "name": r["name"], "main_muscles": r["primary"], "equipment": r["equipment"] or "bodyweight"}
                for r in search(db, a.query, a.muscle, a.kind, limit=25, user_id=user.id)]

    def propose_week_plan(a: Any) -> dict[str, Any]:
        if a.confirm:
            msg = pending_before["plan_proposal"]
            if msg is None:
                raise ToolRejected("There is no plan the user has seen yet. Call with confirm=false, show it, and wait for the user.")
            return _apply_plan(db, user, msg)
        rows = planning.check_plan(db, user, a, clock.today())
        changes = planning.preview(db, user, a, rows)
        if not changes:
            raise ToolRejected("This is the plan the user already has: nothing would change.")
        change = short_week.compare(db, user, a, rows)
        if lost := short_week.problems(db, change, a.left_out):
            raise ToolRejected("This change deletes planned work from the week:\n- " + "\n- ".join(lost[:10])
                               + "\nMove it to a day the user can train, shorten it, or put its main exercises into another "
                               "session. What really has no place (or the user wants gone) goes into left_out with a reason. "
                               "Then call propose_week_plan again with all days that change.")
        card = {"changes": changes, "leftOut": short_week.left_out_view(change, a.left_out),
                "load": short_week.load_text(change)}
        _decline_pending(db, user, "plan_proposal")
        db.add(CoachMessage(user_id=user.id, role="coach", text="Proposed plan change: " + "; ".join(
            f"{c['day']}: {c['from']} -> {c['to']}" for c in changes), payload={
                "kind": "plan_proposal", "status": "pending", "args": a.model_dump(mode="json"), **card}))
        db.commit()
        shown.append(card)
        return {"saved": False, "shown_to_user": card, "next": "Ask the user to check it and apply it."}

    def propose_approach(a: Any) -> dict[str, Any]:
        from app.services import approach
        if a.confirm:
            msg = pending_before["approach_proposal"]
            if msg is None:
                raise ToolRejected("There is no approach the user has seen yet. Call with confirm=false, show it, and wait for the user.")
            approach.accept(db, user, msg)
            shown.append({"plan_week": True})
            if mcp:  # nothing starts the program job here: the AI app writes the program itself
                return {"saved": True, "next": "Saved. Now write the program from it: propose_program with confirm=false "
                        "(search_exercises for ids), show it to the user and save it once they agree."}
            return {"saved": True, "next": "Saved: the app now writes the program from it; your answer needs no tool."}
        shown.append({"approach": approach.show(db, user, a)})
        return {"saved": False, "shown_to_user": True, "next": "Ask the user to check it: apply it or say what to change."}

    def get_progress(_: Any) -> dict[str, Any]:
        from app.services import progress, strength_progress
        out = progress.summary(db, user)
        points = {x["exercise"]: [{"date": r["date"].isoformat(), "kg": r["value"], "top_kg": r["top"], "reps": r["reps"],
                                   **({"finding_weight": True} if r["finding"] else {})} for r in x["points"]]
                  for x in strength_progress.lifts(db, user)}
        for lift in out["lifts"]:
            lift["points"] = points.get(lift["exercise"], [])
        return out | {"endurance_trends": raw().get("endurance_trends", {})}

    def get_program(_: Any) -> dict[str, Any]:
        from app.services import programs
        return programs.brief(db, user, programs.active(db, user))

    def get_sample_plans(a: Any) -> dict[str, Any]:
        from app.services import sample_plans
        if not a.ids:
            return {"sample_plans": sample_plans.coach_index(), "next": "Call again with the ids that fit to read them in full."}
        return {"sample_plans": [sample_plans.coach_view(x) for x in a.ids]}

    def propose_program(a: Any) -> dict[str, Any]:
        from app.services import programs
        if a.confirm:
            msg = pending_before["program_proposal"]
            if msg is None:
                raise ToolRejected("There is no program the user has seen yet. Call with confirm=false, show it, and wait for the user.")
            programs.accept(db, user, msg)
            return {"saved": True, "next": _program_saved(db, user)}
        shown.append({"program": programs.show(db, user, a)})
        return {"saved": False, "shown_to_user": True, "next": "Ask the user to check it and apply it."}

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
        _decline_pending(db, user, "profile_proposal")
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
        fields = profile_svc.tool_activity_fields(a.model_dump(mode="json"))
        schedule = fields["schedule"]
        activities_svc.propose(db, user, fields)
        items = [{"label": "Activity", "value": fields["title"]},
                 {"label": "When", "value": profile_svc.schedule_text(schedule)},
                 {"label": "Length", "value": f"{a.minutes} min, {a.intensity}"}]
        if fields["loads"]:
            items.append({"label": "Loads", "value": ", ".join(fields["loads"])})
        shown.append({"title": "Your activity, if you apply", "items": items})
        return {"saved": False, "shown_to_user": items, "next": "Ask the user to check it and apply it."}

    return {"get_profile": get_profile, "get_intake": get_intake, "get_week_plan": get_week_plan, "get_recent_training": get_recent_training,
            "get_progress": get_progress, "search_exercises": search_exercises, "update_profile": update_profile,
            "add_own_activity": add_own_activity, "propose_week_plan": propose_week_plan,
            "propose_approach": propose_approach, "get_program": get_program, "get_sample_plans": get_sample_plans,
            "propose_program": propose_program}


def send_message(db: Session, user: User, text: str) -> dict[str, Any]:
    """Coach chat. Profile, own-activity and plan changes become pending proposals; the user applies them."""
    if not ai_on(db, user):
        raise AiOff("The coach is switched off (manual mode).")
    pending_before = pending_proposals(db, user)
    shown: list[dict[str, Any]] = []  # proposals created in this turn, for the reply
    handlers = chat_tools(db, user, pending_before, shown)
    turns, lead = _history(db, user)
    from app.services.approach import system_prompt
    res = _run(db, user, "coach_chat", lead + text, handlers, system=system_prompt("coach_chat"),
               timeout=get_settings().ai_timeout_seconds, history=turns, max_rounds=8, max_tokens=16000)
    reply_text = res.text.strip() or ("Please check this:" if shown else "Done.")
    db.add(CoachMessage(user_id=user.id, role="user", text=text))
    db.add(CoachMessage(user_id=user.id, role="coach", text=reply_text))
    db.commit()
    out: dict[str, Any] = {"from": "claude", "text": reply_text}
    if any(x.get("plan_week") for x in shown):
        out["planWeek"] = True  # an approach was agreed in this turn: the router starts planning the week
    cards = [x for x in shown if not x.get("plan_week")]
    if cards:
        last = cards[-1]
        out.update({k: last[k] for k in ("changes", "leftOut", "load", "approach", "program") if k in last} or {"proposal": last})
    return out


def messages_view(db: Session, user: User, limit: int = 40) -> list[dict[str, Any]]:
    """The conversation so far, oldest first. A proposal still waiting for an answer carries its card."""
    rows = list(db.scalars(select(CoachMessage).where(CoachMessage.user_id == user.id)
                           .order_by(CoachMessage.id.desc()).limit(limit)))[::-1]
    out: list[dict[str, Any]] = []
    card: dict[str, Any] = {}  # a waiting proposal is stored before the turn's texts: it goes on the coach's reply
    for r in rows:
        kind = (r.payload or {}).get("kind")
        if kind in PROPOSAL_KINDS:
            if r.payload.get("status", "pending") != "pending":
                continue
            if kind == "plan_proposal":
                card = {"changes": r.payload.get("changes", []), "leftOut": r.payload.get("leftOut", []),
                        "load": r.payload.get("load", "")}
            elif kind == "approach_proposal":
                from app.services.approach import card as approach_card
                card = {"approach": approach_card(r.payload.get("approach", {}))}
            elif kind == "program_proposal":
                from app.services.programs import card as program_card
                card = {"program": program_card(r.payload.get("program", {}))}
            elif kind == "profile_proposal":
                card = {"proposal": {"title": "Your profile, if you apply", "items": r.payload.get("items", [])}}
            elif act := r.payload.get("activity"):
                card = {"proposal": {"title": "Your activity, if you apply", "items": [
                    {"label": "Activity", "value": act.get("title", "")},
                    {"label": "When", "value": profile_svc.schedule_text(act.get("schedule", {"type": "weekly", "days": []}))},
                    {"label": "Length", "value": f"{act.get('minutes', 0)} min, {act.get('intensity', '')}"}]}}
            continue
        if kind or not r.text:
            continue
        out.append({"from": "you" if r.role == "user" else "claude", "text": r.text})
        if card and r.role != "user":
            out[-1] |= card
            card = {}
    if card:
        out.append({"from": "claude", "text": "", **card})
    return out


def resolve_proposal(db: Session, user: User, apply: bool) -> dict[str, Any]:
    """The Apply / dismiss buttons under a proposal in the chat. Works without the AI."""
    from app.services.plan import NotFound
    msgs = [m for k in PROPOSAL_KINDS if (m := _pending(db, user, k))]
    if not msgs:
        raise NotFound("proposal")
    msg = max(msgs, key=lambda m: m.id)
    if msg.payload["kind"] == "approach_proposal":
        from app.services import approach
        if not apply:
            msg.payload = {**msg.payload, "status": "declined"}
            db.commit()
            message = "Okay, nothing was changed. Tell me what to change and I suggest it again."
        else:
            approach.accept(db, user, msg)
            message = PLANNING_NOW
        db.add(CoachMessage(user_id=user.id, role="coach", text=message))
        db.commit()
        return {"ok": True, "message": message, **({"planWeek": True} if apply else {})}
    if msg.payload["kind"] == "program_proposal":
        from app.services import programs
        if apply:
            try:
                programs.accept(db, user, msg)
            except ToolRejected as e:
                msg.payload = {**msg.payload, "status": "declined"}
                db.commit()
                return {"ok": False, "message": str(e)}
            message = _program_saved(db, user)
        else:
            msg.payload = {**msg.payload, "status": "declined"}
            message = "Okay, your program stays as it is. Tell me what to change and I suggest it again."
        db.add(CoachMessage(user_id=user.id, role="coach", text=message))
        db.commit()
        return {"ok": True, "message": message}
    if msg.payload["kind"] == "plan_proposal":
        if apply:
            try:
                _apply_plan(db, user, msg)
            except ToolRejected as e:
                msg.payload = {**msg.payload, "status": "declined"}
                db.commit()
                return {"ok": False, "message": str(e)}
        else:
            msg.payload = {**msg.payload, "status": "declined"}
            db.commit()
        what = "Your plan is updated."
    elif msg.payload["kind"] == "profile_proposal":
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
    message = f"Done. {what}" if apply else "Okay, nothing was changed."
    # kept in the conversation, so the chat shows it again later and the coach knows the answer
    db.add(CoachMessage(user_id=user.id, role="coach", text=message))
    db.commit()
    # Getting started: the profile is now enough to plan from and nothing is agreed yet, so the screen asks the
    # coach for the weekly approach next (POST /api/coach/approach), without the user having to ask.
    if apply and msg.payload["kind"] == "profile_proposal" and _ready_for_approach(db, user):
        return {"ok": True, "message": message, "suggestApproach": True}
    return {"ok": True, "message": message, "canUndo": apply and bool(msg.payload.get("undo"))}


def undo_proposal(db: Session, user: User) -> dict[str, Any]:
    """Undo right after Apply: a week change or an own activity, the last one applied. Profile, approach and program
    changes have no undo; they are changed again in the chat."""
    from app.services import planning
    from app.services.plan import NotFound

    rows = db.scalars(select(CoachMessage).where(CoachMessage.user_id == user.id,
                                                 CoachMessage.payload["kind"].astext.in_(PROPOSAL_KINDS))
                      .order_by(CoachMessage.updated_at.desc(), CoachMessage.id.desc()))
    msg = next((m for m in rows if m.payload.get("status") == "applied"), None)
    undo = (msg.payload.get("undo") if msg else None) or None
    if undo is None:
        raise NotFound("undo")
    if msg.payload["kind"] == "plan_proposal":
        planning.restore(db, user, undo)
    else:
        activities_svc.undo_confirm(db, user, undo)
    msg.payload = {k: v for k, v in msg.payload.items() if k != "undo"} | {"status": "undone"}
    message = "Undone. Everything is back as it was."
    db.add(CoachMessage(user_id=user.id, role="coach", text=message))
    db.commit()
    return {"ok": True, "message": message}


def _ready_for_approach(db: Session, user: User) -> bool:
    """The profile is enough to plan from and nothing is agreed or running yet. A program the user started or wrote
    themselves is a choice too: the coach does not suggest another one over it."""
    from app.services import planning, programs
    p = profile_svc.get_profile(db, user)
    return bool(p and not p.approach and programs.active(db, user) is None and ai_on(db, user) and planning.ready(db, user))


# ---- next weights after a finished session -----------------------------------------------------
def next_weights(db: Session, user: User, slug: str) -> None:
    """Best effort, never raises: set next targets and, when the user wants it (`users.coach_note`), write the coach
    note. Without AI nothing happens."""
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
    from app.services import planning  # late: it imports this module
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
                             "planned": {"sets": x.get("sets"), "reps": x.get("reps"), "weight_kg": x.get("weight"),
                                         **planning.per_set_out(x), **supersets.mark(x)},
                             "logged": [{"weight_kg": g.weight, "reps": g.reps} for g in sorted(mine, key=lambda g: g.set_number)],
                             **({"body_weight_share": body_weight.share(x["id"])} if body_weight.share(x["id"]) else {})}
    if not done:
        return
    upcoming = list(db.scalars(select(PlannedSession).where(
        PlannedSession.user_id == user.id, PlannedSession.id != s.id, PlannedSession.status == "planned",
        PlannedSession.kind == "strength", PlannedSession.date >= clock.today()).order_by(PlannedSession.date, PlannedSession.id).limit(6)))

    decided: set[str] = set()

    def set_next_weights(a: Any) -> dict[str, Any]:
        if a.exercise not in done:
            raise ToolRejected(f"{a.exercise!r} was not logged in this session. Use one of: {', '.join(done)}.")
        last = max((g["weight_kg"] or 0) for g in done[a.exercise]["logged"])
        check_weight_jump(last, a.weight_kg)
        from app.services import programs
        per_set = [{"reps": st.reps, "weight": st.weight_kg} for st in a.per_set] if a.per_set else None
        programs.set_target(db, user, a.exercise, a.weight_kg, a.reps, a.why, per_set)  # every later week of the program
        db.commit()
        decided.add(a.exercise)
        target = {"weight": a.weight_kg, "reps": a.reps, "why": a.why, "per_set": per_set}
        for nxt in upcoming:
            exercises = nxt.content.get("exercises", [])
            if any(x["id"] == a.exercise for x in exercises):
                nxt.content = {**nxt.content, "exercises": [
                    planning.apply_target(x, target) if x["id"] == a.exercise else x for x in exercises]}
                db.commit()
                programs.refresh_weights(db, user)  # the later weeks of the program block too
                return {"saved": True, "session": nxt.slug, "date": nxt.date.isoformat()}
        programs.refresh_weights(db, user)
        return {"saved": False, "note": "No upcoming planned session contains this exercise."}

    request = json.dumps({
        "task": "A gym session just finished. For each exercise decide the next weight and reps with set_next_weights "
                "(one call per exercise, only for exercises in 'finished'). "
                + ("Then reply with one or two plain sentences for the user about how the session went and what comes "
                   "next. Training suggestion, not medical advice. " if user.coach_note else
                   "Make all calls in one reply and write no text: the user does not read any. ") +
                "When the sets should differ (a top set and back-off sets, a pyramid), give per_set; "
                "otherwise one weight_kg and reps for every set. "
                "For an exercise with body_weight_share, weight_kg is what is added on top of body weight (0 = body "
                "weight only); the load moved is body_weight_share × the body weight in the context plus weight_kg. "
                "progress.lifts in the context has each lift's trend: for one marked stalled, consider changing reps "
                "or sets, or a lighter session, instead of the same weight again.",
        "finished": {"title": s.title, "date": s.date.isoformat(), "feel": result.feel or "", "exercises": list(done.values())},
        "upcoming_sessions": [{"date": n.date.isoformat(), "exercises": [
            {"exercise": x["id"], "sets": x.get("sets"), "reps": x.get("reps"), "weight_kg": x.get("weight"),
             **planning.per_set_out(x)} for x in n.content.get("exercises", [])]} for n in upcoming]}, ensure_ascii=False)
    res = _run(db, user, "weights", request, {"set_next_weights": set_next_weights}, system=planner.load_prompt("planner"),
               timeout=get_settings().ai_quick_timeout_seconds, tools=tool_defs(["set_next_weights"]), max_rounds=4,
               max_invalid_rounds=2, max_tokens=4000,
               stop_when=None if user.coach_note else lambda: decided >= done.keys())  # no extra round just for "done"
    if user.coach_note:
        result.coach_note = res.text.strip()[:500]
        db.commit()


# ---- note after a recorded endurance workout ----------------------------------------------------
def workout_notes(db: Session, user: User, limit: int = 2) -> int:
    """For recorded endurance workouts of the last two days that counted for a planned session: one short
    coach note on how it went against the plan (shown on the workout screen). Best effort, each tried once;
    never raises. Without AI nothing happens. With the note switched off (`users.coach_note`) the coach only looks
    whether the next planned session of that sport should change. Returns how many notes were written."""
    try:
        if not ai_on(db, user):
            return 0
        acts = [a for a in db.scalars(select(Activity).where(
            Activity.user_id == user.id, Activity.kind == "endurance", Activity.source != "manual",
            Activity.matched_session_id.is_not(None), Activity.start >= clock.now() - dt.timedelta(days=2))
            .order_by(Activity.start)) if not a.metrics.get("coach") and not a.metrics.get("coach_tried")]
        written = 0
        for a in acts[:limit]:
            a.metrics = {**a.metrics, "coach_tried": True}
            db.commit()
            if _workout_note(db, user, a):
                written += 1
        return written
    except Exception as e:  # noqa: BLE001 - the import and the worker must never fail because of the AI
        db.rollback()
        log.warning("workout note skipped for user %s: %s", user.id, clean(str(e)))
        return 0


def _workout_note(db: Session, user: User, a: Activity) -> bool:
    from app.services import garmin_sync
    row = coach_svc.activity_row(db, user, a)
    if not row.get("planned"):
        return False
    done_as = garmin_sync.sport_for((a.metrics or {}).get("sport", "")) or row["planned"]["sport"]
    nxt = db.scalar(select(PlannedSession).where(
        PlannedSession.user_id == user.id, PlannedSession.status == "planned", PlannedSession.kind == "endurance",
        PlannedSession.sport == done_as, PlannedSession.date > clock.local(a.start).date(),
        PlannedSession.date >= clock.today()).order_by(PlannedSession.date, PlannedSession.id).limit(1))

    if nxt is None and not user.coach_note:
        return False  # nothing to change and nothing to write

    def set_next_workout(args: Any) -> dict[str, Any]:
        if nxt is None:
            raise ToolRejected("There is no planned session of this sport to change. Just write the note.")
        steps = [st.model_dump(exclude_none=True) for st in args.steps]
        minutes = sum(st["minutes"] for st in steps)
        p = profile_svc.get_profile(db, user)
        day = ((p.availability or {}) if p else {}).get(fmt.WEEKDAYS[nxt.date.weekday()], {})
        limit = int(day.get("minutes") or 0) if isinstance(day, dict) else 0  # 0: the coach picks the length
        cap = min(240, limit) if limit else 240
        if minutes > cap:
            raise ToolRejected(f"The steps add up to {minutes} min; that day allows {cap} min at most.")
        notes = [n for n in nxt.content.get("notes", []) if not n.startswith("Coach: ")]
        nxt.content = {**nxt.content, "steps": steps, "notes": [f"Coach: {args.why}", *notes]}
        nxt.minutes = minutes
        if args.title:
            nxt.title = args.title
        db.commit()
        return {"saved": True, "session": nxt.slug, "date": nxt.date.isoformat(), "minutes": minutes}

    request = json.dumps({
        "task": "An endurance workout was just recorded. If the recording gives a reason (intervals clearly too "
                "easy or not reached, poor recovery, another sport done), change the next session of this sport "
                "with set_next_workout, keeping its purpose; otherwise leave it. "
                + ("Then reply with two or three plain "
                   "sentences for the user: how it went against the plan (were the intervals in the planned zone, how "
                   "did heart rate recover, did anything differ such as another sport or length), how it compares "
                   "with earlier workouts in endurance_trends when that shows a change, and what comes next. Use "
                   "numbers sparingly. Training suggestion, not medical advice." if user.coach_note else
                   "Write no text for the user; if nothing should change, reply only with: ok"),
        "workout": row,
        "next_session_of_this_sport": ({"date": nxt.date.isoformat(), "title": nxt.title, "minutes": nxt.minutes,
                                        "steps": nxt.content.get("steps", [])} if nxt else None)},
        ensure_ascii=False)
    res = _run(db, user, "workout_note", request, {"set_next_workout": set_next_workout},
               tools=tool_defs(["set_next_workout"]) if nxt else [], system=planner.load_prompt("planner"),
               timeout=get_settings().ai_quick_timeout_seconds, max_rounds=3, max_invalid_rounds=2, max_tokens=3000,
               stop_after=frozenset() if user.coach_note else frozenset({"set_next_workout"}))
    note = res.text.strip()[:600] if user.coach_note else ""
    if note:
        a.metrics = {**a.metrics, "coach": note}
        db.commit()
    return bool(note)


# ---- the weekly check ----------------------------------------------------------------------------
REVIEW_HOUR = 18  # on Sunday from this hour the week just ending is checked; until then the week before


def review_week(now: dt.datetime) -> dt.date:
    """The Monday of the week the check is about: this week from Sunday evening on, else the week before."""
    local = clock.local(now)
    cur = clock.monday(local.date())
    return cur if local.weekday() == 6 and local.hour >= REVIEW_HOUR else cur - dt.timedelta(weeks=1)


def _review_tried(db: Session, user: User, week: dt.date) -> bool:
    return db.scalar(select(CoachMessage.id).where(
        CoachMessage.user_id == user.id, CoachMessage.payload["kind"].astext.in_(("weekly_review", "weekly_review_tried")),
        CoachMessage.payload["week"].astext == week.isoformat()).limit(1)) is not None


def _points_of(text: str) -> list[str]:
    """The reply's lines that start with "- " (or a bullet), cleaned; at most four."""
    out = [re.sub(r"^\s*(?:[-*•]|\d+[.)])\s*", "", line).strip() for line in text.splitlines()
           if re.match(r"^\s*(?:[-*•]|\d+[.)])\s+\S", line)]
    return [p[:300] for p in out if p][:4]


def weekly_review(db: Session, user: User) -> bool:
    """Once a week (Sunday from 18:00, or later in the week for the week before): the coach reads the week's
    progress numbers and writes three or four short points for Progress › Coach's weekly check. Saved as a coach
    message with payload kind `weekly_review` (not shown in the chat). Tried once per week, even if it fails; a
    week with nothing planned or done is skipped. Without AI nothing happens. Never raises."""
    try:
        if not ai_on(db, user):
            return False
        week = review_week(clock.now())
        if _review_tried(db, user, week):
            return False
        end = week + dt.timedelta(days=7)
        sessions = list(db.scalars(select(PlannedSession).where(
            PlannedSession.user_id == user.id, PlannedSession.date >= week, PlannedSession.date < end)))
        if not sessions:
            return False
        db.add(CoachMessage(user_id=user.id, role="coach", text="",
                            payload={"kind": "weekly_review_tried", "week": week.isoformat()}))
        db.commit()
        week_rows = [{"date": s.date.isoformat(), "kind": s.kind, "title": s.title, "status": s.status} for s in sessions]
        request = json.dumps({
            "task": "Write the user's weekly check for the week starting " + week.isoformat() + ". Read the progress "
                    "numbers in the context (progress: the program's goals against their numbers, each lift's trend "
                    "and stall, the strength index, planned against done; endurance_trends; weekly_set_targets) and "
                    "this week's sessions below. Reply with three or four short points, each on its own line starting "
                    "with '- ': what went well, what is behind or stalled and why it may be, and one concrete next "
                    "step (for a stalled lift, a change of reps, sets or a lighter week; the user can ask you in the "
                    "chat to change the program). Plain words, numbers sparingly, no greeting. Training suggestion, "
                    "not medical advice.",
            "week_sessions": week_rows}, ensure_ascii=False)
        res = _run(db, user, "weekly_review", request, {}, tools=[], system=planner.load_prompt("planner"),
                   timeout=get_settings().ai_quick_timeout_seconds, max_rounds=1, max_invalid_rounds=1, max_tokens=3000)
        points = _points_of(res.text)
        if not points:
            return False
        sunday = week + dt.timedelta(days=6)
        db.add(CoachMessage(user_id=user.id, role="coach", text="\n".join(f"- {p}" for p in points),
                            payload={"kind": "weekly_review", "week": week.isoformat(),
                                     "date": min(sunday, clock.today()).isoformat(), "points": points}))
        db.commit()
        return True
    except Exception as e:  # noqa: BLE001 - the worker must never fail because of the AI
        db.rollback()
        log.warning("weekly check skipped for user %s: %s", user.id, clean(str(e)))
        return False

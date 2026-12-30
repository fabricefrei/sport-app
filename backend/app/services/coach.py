"""Coach screen data: quick actions, the last plan-change proposal, and "What the coach sees"."""
import datetime as dt
import ipaddress
import json
from typing import Any
from urllib.parse import urlparse

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ai.context import build_context
from app.models import Activity, AiCall, Metric, PlannedSession, SessionResult, User
from app.services import ai_usage, any_day, body_weight, clock, endurance, endurance_progress, fmt, garmin_sync, sports, training_base
from app.services.ai_settings import LABELS, effective_settings
from app.services.approach import to_context as approach_context
from app.services.programs import active as active_program
from app.services.programs import to_context as program_context
from app.services.profile import active_focus_notes, get_profile, own_activities
from app.services.progress import COUNTED_ONLY, sets_per_group, week_targets
from app.services.progress import summary as progress_summary
from app.services.strength_progress import index as strength_index

QUICK_ACTIONS = [
    {"id": "goal", "label": "Change my goal or time", "icon": "◎"},
    {"id": "trip", "label": "Plan around a trip", "icon": "✈"},
    {"id": "sick", "label": "I’m sick or hurt", "icon": "+"},
    {"id": "why", "label": "Why this weight?", "icon": "?"},
    {"id": "sport", "label": "Add a sport or class", "icon": "★"},
]
NEVER_SENT = [
    "Your name, email and birthday",
    "Where you trained: GPS tracks, places, gym names",
    "The second-by-second heart rate and power recordings (the app works out the summaries from them at home)",
    "Sleep, body measurements and your body weight history (only the latest weight goes out)",
    "Your Garmin login",
    "Other users' data",
]
PURPOSES = {"checkin": "Re-plan after check-in", "plan_week": "Weekly planning", "coach_chat": "Coach chat",
            "program": "Write your program", "program_review": "Review your program", "approach": "Suggest an approach",
            "profile": "Understand your profile", "weights": "Next weights", "workout_note": "Note on a recorded workout",
            "weekly_review": "Weekly check",
            "provider_test": "Connection test",
            "muscle_check": "Check exercise muscles",
            "importance": "What stays when time is short",
            "exercise_pose": "Draw an exercise",  # past calls only: the coach drew exercises until 2026-12-19
            "mcp": "Request from your AI app (MCP)"}
GROUPS = [  # group title, context keys in it
    ("Goal and week", ["today", "goal", "goal_written", "priorities", "constraints", "equipment_missing", "availability", "training_days",
                       "own_activities", "approach", "program"]),
    ("Focus and check-ins", ["focus_notes"]),
    ("Training summaries", ["weekly_sets", "weekly_set_targets", "training_base", "recent_sessions", "recent_activities", "endurance_trends",
                            "power_summary", "hr_summary", "fitness", "body_weight", "progress"]),
]


def extras_view(db: Session, user: User) -> dict[str, Any]:
    garmin = db.scalar(select(Activity.id).where(Activity.user_id == user.id, Activity.source == "garmin").limit(1))
    return {"actions": QUICK_ACTIONS,
            "context": {"focusNotes": len(active_focus_notes(db, user)), "garmin": garmin is not None}}


def recent_sessions(db: Session, user: User, days: int) -> list[dict[str, Any]]:
    """Finished sessions of the last `days` days: summaries only (date, kind, title, minutes, feel, volume)."""
    rows = db.execute(
        select(PlannedSession, SessionResult).outerjoin(SessionResult, SessionResult.session_id == PlannedSession.id)
        .where(PlannedSession.user_id == user.id, PlannedSession.status == "done",
               PlannedSession.date > clock.today() - dt.timedelta(days=days)).order_by(PlannedSession.date.desc())).all()
    took = {i: m for i, m in db.execute(select(Activity.matched_session_id, Activity.minutes).where(
        Activity.user_id == user.id, Activity.matched_session_id.in_([s.id for s, _ in rows])))}  # not what was planned
    return [{"date": s.date.isoformat(), "kind": s.kind, "title": s.title, "minutes": took.get(s.id) or s.minutes,
             **({k: v for k, v in (("sport", sports.label(s.sport)), ("intensity", s.content.get("intensity"))) if v} if s.content.get("logged") else {}),
             "feel": (r.feel if r else "") or "", "volume_kg": (r.volume if r else 0) or 0} for s, r in rows]


ACTIVITY_FIELDS = {  # context field -> key in Activity.metrics (summaries only, never streams)
    "avg_hr": "avg_hr", "max_hr": "max_hr", "avg_power_w": "avg_power", "normalized_power_w": "normalized_power",
    "tss": "tss", "hr_load": "hr_load", "hr_drift_pct": "hr_drift_pct", "efficiency_factor": "ef",
    "elevation_gain_m": "elevation_gain_m", "hr_zone_minutes": "hr_zone_minutes",
    "power_zone_minutes": "power_zone_minutes", "intervals": "intervals",
}
INTERVAL_FIELDS = ("n", "planned_min", "zone_planned", "duration_s", "avg_hr", "max_hr", "avg_power", "pace_s_km",
                   "avg_speed_kmh", "zone_reached", "result", "hr_drop_60s")


def recent_activities(db: Session, user: User, days: int) -> list[dict[str, Any]]:
    """Recorded workouts (Garmin, FIT) of the last `days` days as summary numbers."""
    acts = db.scalars(select(Activity).where(
        Activity.user_id == user.id, Activity.source != "manual",
        Activity.start >= clock.at(clock.today() - dt.timedelta(days=days), 0)).order_by(Activity.start.desc()))
    return [activity_row(db, user, a) for a in list(acts)]


def activity_row(db: Session, user: User, a: Activity) -> dict[str, Any]:
    """One recorded workout as the coach sees it: summary numbers, the planned session it counted for and its
    intervals planned against done. Never the curve."""
    m = a.metrics or {}
    row: dict[str, Any] = {"date": clock.local(a.start).date().isoformat(), "kind": a.kind,
                           "sport": (m.get("own_sport") or {}).get("name") or m.get("sport", ""), "minutes": a.minutes}
    if m.get("intensity"):  # how hard it was, added by the user
        row["intensity"] = m["intensity"]
    if a.distance_km is not None:
        row["distance_km"] = a.distance_km
    row.update({k: m[src] for k, src in ACTIVITY_FIELDS.items() if m.get(src) not in (None, [], {})})
    planned = db.get(PlannedSession, a.matched_session_id) if a.matched_session_id else None
    if planned is not None and planned.user_id == user.id:
        row["planned"] = {"title": planned.title, "sport": planned.sport or "", "minutes": planned.minutes}
        steps = (planned.content or {}).get("steps") or []
        if a.kind == "endurance" and steps:
            found = endurance.analyse(m, steps, sport=garmin_sync.sport_for(m.get("sport", "")),
                                      ftp=garmin_sync._latest_metric(db, user, "ftp"))
            if found.get("intervals"):  # plan against done; replaces the device's own lap list
                row["intervals"] = [{k: i[k] for k in INTERVAL_FIELDS if i.get(k) is not None}
                                    for i in found["intervals"]]
                row["intervals_from"] = found.get("source", "")
    return row


def raw_context(db: Session, user: User) -> dict[str, Any]:
    """Everything a planning call may use, before the allow-list in ai/context.py filters it."""
    from app.services.planning import _missing_equipment  # late: planning imports this module

    any_day.roll(db, user)
    today = clock.today()
    _, missing = _missing_equipment(db, user)
    p = get_profile(db, user)
    items = [i["label"] for i in (p.items if p else []) if isinstance(i, dict) and "label" in i]
    avail = p.availability if p else {}
    last = lambda metric: db.scalar(select(Metric).where(  # noqa: E731
        Metric.user_id == user.id, Metric.metric == metric).order_by(Metric.measured_on.desc(), Metric.id.desc()))
    ftp, vo2, strength = last("ftp"), last("vo2max"), strength_index(db, user)
    vo2_cycling = last("vo2max_cycling")
    bw = last(body_weight.METRIC)
    vo2_before = db.scalar(select(Metric).where(
        Metric.user_id == user.id, Metric.metric == "vo2max", Metric.measured_on <= today - dt.timedelta(days=28))
        .order_by(Metric.measured_on.desc(), Metric.id.desc()).limit(1))
    hrs = [a.metrics["avg_hr"] for a in db.scalars(select(Activity).where(
        Activity.user_id == user.id, Activity.start >= clock.at(today - dt.timedelta(days=28), 0)))
        if a.metrics.get("avg_hr")]
    base = training_base.summary(db, user)
    hint = training_base.suggestion(db, user, base)
    return {
        "today": today.isoformat(),
        "goal": p.statement if p else "",
        "approach": approach_context(p.approach if p else None),
        "program": program_context(active_program(db, user), today),
        "goal_written": clock.local(p.statement_at).date().isoformat() if p and p.statement_at else "",
        "priorities": items,
        "about": {k: v for k, v in ((p.about or {}) if p else {}).items() if isinstance(v, str) and v},
        "constraints": [c for c in (p.constraints if p else []) if isinstance(c, str)],
        "equipment_missing": sorted(missing),  # at the gym the user trains at, as in the plans
        "availability": [{"day": d, "on": bool(avail[d].get("on")),
                          **({"max_minutes": m} if (m := int(avail[d].get("minutes") or 0)) else {})}
                         for d in fmt.WEEKDAYS if d in avail],
        "training_days": "any" if any_day.on(user) else "",
        "days_off": [{k: e[k] for k in ("from", "to", "allow")} for e in ((p.days_off or []) if p else [])
                     if e["to"] >= clock.monday(today).isoformat()],
        "focus_notes": [{"kind": n.kind, "text": n.text, "since": n.since.isoformat()}
                        for n in active_focus_notes(db, user)],
        "own_activities": [{"title": a.title, "schedule": a.schedule.get("type", ""), "minutes": a.minutes,
                            "intensity": a.intensity, "loads": a.loads,
                            **({"date": a.schedule["date"]} if a.schedule.get("date") else {}),
                            **({"weekday": ", ".join(a.schedule.get("days", []))} if a.schedule.get("days") else {}),
                            **({"not_on": off} if (off := [d for d in a.schedule.get("skip", [])
                                                                 if d >= clock.monday(today).isoformat()]) else {})}
                           for a in own_activities(db, user)],
        "weekly_sets": sets_per_group(db, user, clock.monday(today)),
        "weekly_set_targets": [{"group": t["label"], "done": t["sets"], "min": t["min"], "max": t["max"],
                                **({"planned": t["planned"]} if "planned" in t else {}),
                                **({"focus": True} if t.get("focus") else {})} for t in week_targets(db, user)
                               if t["label"] not in COUNTED_ONLY.values()],  # these are in weekly_sets only
        "training_base": {**base, **({"app_suggests": hint} if hint else {})},
        "recent_sessions": recent_sessions(db, user, 14),
        "recent_activities": recent_activities(db, user, 14),
        "endurance_trends": endurance_progress.trends(db, user),
        "power_summary": {"ftp_w": ftp.value} if ftp else {},
        "hr_summary": {"avg_hr": round(sum(hrs) / len(hrs))} if hrs else {},
        "fitness": {**({"vo2max": vo2.value} if vo2 else {}),
                    **({"vo2max_4_weeks_ago": vo2_before.value} if vo2_before else {}),
                    **({"vo2max_cycling": vo2_cycling.value} if vo2_cycling else {}),
                    **({"strength_score": strength["value"]} if strength else {})},
        "body_weight": {"kg": bw.value, "date": bw.measured_on.isoformat()} if bw else {},
        "progress": progress_summary(db, user),
    }


def leaves_network(provider: str, base_url: str) -> bool:
    """Claude always leaves the network; a self-hosted server only if its address is not private."""
    if provider != "openai_compatible":
        return True
    host = urlparse(base_url).hostname or ""
    if host in ("", "localhost") or host.endswith((".local", ".lan", ".internal", ".ts.net")) or "." not in host:
        return False
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return True
    return not (ip.is_private or ip.is_loopback)


def view(db: Session, user: User) -> dict[str, Any]:
    eff = effective_settings(db, user)
    ctx, sent = build_context(raw_context(db, user))
    sent_by_key = dict(zip(ctx, sent, strict=True))  # build_context returns one line per key, in order
    groups = [{"group": title, "items": [sent_by_key[k] for k in keys if k in sent_by_key]} for title, keys in GROUPS]
    manual = eff["mode"] == "manual"
    call = None if manual else db.scalar(select(AiCall).where(AiCall.user_id == user.id)
                                         .order_by(AiCall.created_at.desc(), AiCall.id.desc()).limit(1))
    last_call = {"when": "No calls yet", "purpose": "", "size": ""}
    if call is not None:
        at = clock.local(call.created_at)
        days = (clock.today() - at.date()).days
        day = "Today" if days == 0 else "Yesterday" if days == 1 else fmt.day_month(at.date())
        last_call = {"when": f"{day} {fmt.clock(at)}", "purpose": PURPOSES.get(call.purpose, call.purpose),
                     "size": fmt.size(len(call.sent_summary.encode())),
                     "model": fmt.model_name(call.model) if call.model else ""}
    return {
        "provider": "Manual mode (no AI)" if manual else LABELS.get(eff["provider"], eff["provider"]),
        "leavesNetwork": False if manual else leaves_network(eff["provider"], eff["base_url"]),
        "model": "" if manual else fmt.model_name(eff["model"] or ""),
        "usage": ai_usage.usage_view(db, user, PURPOSES) if not manual else {"month": "", "models": "", "calls": []},
        "lastCall": last_call,
        "sent": [] if manual else [g for g in groups if g["items"]],
        "never": NEVER_SENT,
        "sample": "" if manual else json.dumps(ctx, indent=2, ensure_ascii=False),
    }

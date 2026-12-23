"""The coach's question template for getting started (and for any AI app over MCP): everything a first program
needs, what each question is for and where the answer is saved. The coach reads it with the `get_intake` tool,
takes what the user already said in their own words, and asks only what is still missing.

General on purpose: no sport, level or goal is assumed. Plain data, so a manual-mode form could use it later.
"""
from __future__ import annotations

from typing import Any

# Topics of the free-text `about` notes on the profile (profiles.about), one short text each.
ABOUT_TOPICS = ("experience", "sports", "place", "preferences", "health", "upcoming", "data", "start")

# needed: asked before the coach suggests an approach. The others are asked once, together, and may be skipped.
ITEMS: list[dict[str, Any]] = [
    {"id": "goal", "needed": True, "topic": "Goal",
     "ask": "What do you want from your training? What matters most to you, and is there a date or event you train for?",
     "why": "Everything is planned toward it.",
     "examples": ["feel fitter and healthier", "run a half marathon in May", "get stronger, keep my endurance"],
     "save": "update_profile.goal: the goal in the user's own words (keep their wording; add a date if they name one)"},
    {"id": "days", "needed": True, "topic": "Days and time",
     "ask": "Which days can you train, and is any day limited in time?",
     "why": "Sessions only go on these days; a limit caps that day's session.",
     "examples": ["Mon, Wed, Fri after work, about an hour", "weekends, up to 2 hours"],
     "save": "update_profile.availability: one entry per weekday (on true/false); minutes only where the user names a limit"},
    {"id": "experience", "needed": True, "topic": "Experience and level",
     "ask": "What have you trained in the last year, how often, and for how long have you been training?",
     "why": "Sets the starting dose and how fast it can grow.",
     "examples": ["new to the gym", "two years of strength training, three times a week", "used to run, stopped a year ago"],
     "save": "update_profile.about.experience"},
    {"id": "sports", "needed": False, "topic": "Sports and fixed activities",
     "ask": "Which sports do you like or want in your plan? Do you have fixed classes, team training or regular tours?",
     "why": "The plan uses the sports you enjoy and is built around fixed dates.",
     "examples": ["cycling and some running", "football every Tuesday 19:00, 90 min, hard"],
     "save": "update_profile.about.sports; each fixed date as update_profile.own_activities (once or weekly)"},
    {"id": "place", "needed": False, "topic": "Where and with what",
     "ask": "Where do you train: a gym, at home or outdoors? In a gym, do you prefer machines, free weights or both? "
            "At home, what equipment do you have?",
     "why": "Only exercises with equipment that is there are planned. Machines are easier to start with, and work as well.",
     "examples": ["City Gym, machines are fine", "City Gym, I like free weights", "at home: dumbbells, a bench and a pull-up bar", "outdoors and bodyweight only"],
     "save": "update_profile.gym (name; only_equipment for a home setup, missing_equipment for a gym that lacks something) "
             "and update_profile.about.place (with machines, free weights or both; a beginner who does not know: machines)"},
    {"id": "preferences", "needed": False, "topic": "Preferences",
     "ask": "Anything you prefer or dislike: session length, indoor or outdoor, exercises or sports you do not want?",
     "why": "A plan you like is a plan you keep.",
     "examples": ["no more than 45 min on weekdays", "I hate treadmills", "I like long rides on Sunday"],
     "save": "update_profile.about.preferences; a hard time limit per day as availability minutes"},
    {"id": "health", "needed": False, "topic": "Complaints and limits",
     "ask": "Does anything hurt or hold you back, or is there something a doctor told you to avoid?",
     "why": "Problem areas are trained carefully or left out. The app gives training suggestions, not medical advice.",
     "examples": ["none", "neck gets stiff on the bike", "no overhead pressing after a shoulder operation"],
     "save": "update_profile.focus_notes (kind complaint) for something that bothers them now, update_profile.constraints "
             "for a lasting limit; 'none' as about.health"},
    {"id": "upcoming", "needed": False, "topic": "Coming up",
     "ask": "Anything coming up in the next weeks: a trip, a busy week, a race or an event?",
     "why": "The plan leaves room for it or builds toward it.",
     "examples": ["away 20 to 22 December", "a 100 km ride in June", "nothing planned"],
     "save": "update_profile.about.upcoming with dates"},
    {"id": "data", "needed": False, "topic": "Numbers you know",
     "ask": "Do you know any numbers: FTP on the bike, a recent race time, max heart rate, body weight? A Garmin "
            "account can also be connected under Settings.",
     "why": "Sets endurance zones and starting points without guessing. Optional.",
     "examples": ["FTP 230 W", "10 km in 52 min", "I don't know any"],
     "save": "update_profile.ftp_w for an FTP; other numbers in update_profile.about.data"},
    {"id": "start", "needed": False, "topic": "Start",
     "ask": "When do you want to start, and should the first week be gentle?",
     "why": "The first program starts on that day.",
     "examples": ["this Monday", "today, but take it easy the first week"],
     "save": "update_profile.about.start"},
]

HOW = ("Getting started. Take everything the user already said, in this chat or earlier, and ask only what is still "
       "missing. Needed items first, at most three questions in one message, short and friendly, with one example each "
       "so it is easy to answer. Then ask the open optional items together, once, and say that they may skip them. "
       "Never ask again what is known. When the needed items are known, save everything in ONE update_profile call "
       "(confirm=false, so the user sees one card). Once it is applied, suggest the weekly approach with propose_approach.")


def _known(item: str, ctx: dict[str, Any], gyms: int) -> str:
    """What the app already knows for one item, as a short text; empty if nothing."""
    about = ctx.get("about") or {}
    days = [d["day"] for d in ctx.get("availability", []) if d.get("on")]
    complaints = [n["text"] for n in ctx.get("focus_notes", []) if n.get("kind") == "complaint"]
    if item == "goal":
        return ctx.get("goal", "").strip()
    if item == "days":
        return ", ".join(f"{d['day']}" + (f" (max {d['max_minutes']} min)" if d.get("max_minutes") else "")
                         for d in ctx.get("availability", []) if d.get("on")) if days else ""
    if item == "sports":
        own = [a["title"] for a in ctx.get("own_activities", [])]
        return "; ".join(x for x in [about.get("sports", ""), ", ".join(own)] if x)
    if item == "place":
        missing = ctx.get("equipment_missing", [])
        gym = f"{gyms} gym(s) saved" + (f", missing: {', '.join(missing)}" if missing else "") if gyms else ""
        return "; ".join(x for x in [about.get("place", ""), gym] if x)
    if item == "health":
        return "; ".join(x for x in [about.get("health", ""), ", ".join(complaints), ", ".join(ctx.get("constraints", []))] if x)
    if item == "data":
        ftp = (ctx.get("power_summary") or {}).get("ftp_w")
        bits = [about.get("data", "")] + ([f"FTP {ftp:g} W"] if ftp else [])
        if ctx.get("recent_activities"):
            bits.append("recorded workouts are imported")
        return "; ".join(x for x in bits if x)
    return about.get(item, "")


def intake(ctx: dict[str, Any], gyms: int = 0) -> dict[str, Any]:
    """The template with what is known per item, for the coach (in-app and MCP)."""
    items = [{"id": i["id"], "topic": i["topic"], "needed": i["needed"], "ask": i["ask"], "why": i["why"],
              "examples": i["examples"], "save_with": i["save"], "known": _known(i["id"], ctx, gyms)} for i in ITEMS]
    return {"how": HOW,
            "still_needed": [i["id"] for i in items if i["needed"] and not i["known"]],
            "still_open": [i["id"] for i in items if not i["needed"] and not i["known"]],
            "items": items}

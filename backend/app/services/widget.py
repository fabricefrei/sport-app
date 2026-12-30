"""What the Android app's home screen widgets show: one entry per day from today on, ready to draw. The card on Training
(frontend/js/pages/today.js) follows the same order: change both together. Without fixed days (any_day.py) that card is the
week's list; the widget then shows what was done today, else an own activity of the day, else the list's first workout.

The phone keeps all of them, so the widget turns to the next day by itself, also without a connection. The web app
fetches them while it is open, the widget itself about every half hour (android/.../WidgetData.java)."""
import datetime as dt
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Exercise, PlannedSession, SessionResult, User
from app.services import any_day, clock, fmt, sports
from app.services import plan as plan_svc

DAYS = 14
# The order of Training's card: the gym first, then endurance, then stretching.
KIND_ORDER = {"strength": 0, "endurance": 1, "mobility": 2}
TRAINING = "#/today"
WEEK = {"label": "Training", "sub": "See your week", "href": TRAINING, "starts": False}


def view(db: Session, user: User) -> dict[str, Any]:
    from app.services import coach_ai  # late: it imports modules that import this one's

    any_day.roll(db, user)
    today = clock.today()
    planned = list(db.scalars(
        select(PlannedSession)
        .where(PlannedSession.user_id == user.id, PlannedSession.date >= today,
               PlannedSession.date < today + dt.timedelta(days=DAYS + 7))
        .order_by(PlannedSession.date, PlannedSession.id)))
    with_result = set(db.scalars(select(SessionResult.session_id).where(
        SessionResult.user_id == user.id, SessionResult.session_id.in_([s.id for s in planned]))))
    stored = planned
    planned = [s for s in planned if plan_svc._detail(s, s.id in with_result) or s.content.get("logged")]
    slugs = {x["id"] for s in planned for x in s.content.get("exercises") or []}
    library = {e.slug: e for e in db.scalars(select(Exercise).where(Exercise.slug.in_(slugs)))}

    days = []
    for i in range(DAYS):
        day = today + dt.timedelta(days=i)
        here = sorted((s for s in planned if s.date == day), key=lambda s: KIND_ORDER.get(s.kind, 3))
        after = min((s for s in planned if s.date > day and s.status == "planned"),
                    key=lambda s: (s.date, KIND_ORDER.get(s.kind, 3)), default=None)
        still = next((s for s in here if s.status == "planned"), None)
        done = next((s for s in sorted(here, key=lambda s: bool(s.content.get("logged"))) if s.status == "done"), None)
        own = next(iter(plan_svc.own_left(db, user, day, [s for s in stored if s.date == day])), None)
        if any_day.on(user):
            nxt = min((s for s in planned if s.status == "planned" and clock.monday(day) <= s.date < clock.monday(day) + dt.timedelta(days=7)),
                      key=any_day.in_order, default=None)
            entry = (_done(done, None, day, done.id in with_result) if done else _own(own) if own
                     else _open(nxt, library, "Next") if nxt else _rest(after, day, in_order=True))
            if nxt and (done or own):  # the quick start always has something to start
                entry |= {"quick": _open(nxt, library)["quick"]} | ({"meta": f"Next: {nxt.title}"} if done else {})
        elif still:
            entry = _open(still, library)
        elif own:
            entry = _own(own)
        elif done:
            entry = _done(done, after, day, done.id in with_result)
        else:
            entry = _rest(after, day)
        days.append({"date": day.isoformat(), **entry})
    return {"days": days, "coach": coach_ai.ai_on(db, user)}


def _entry(state: str, tag: str, title: str, *, kind: str = "rest", meta: str = "", short: str = "", href: str = TRAINING,
           button: dict[str, str] | None = None, quick: dict[str, Any] | None = None, picture: str,
           look: dict[str, Any] | None = None) -> dict[str, Any]:
    """`button` = the big button of the large widget, `quick` = the start button of the other widget. `picture` names
    the picture: a movement of the web app, or a key for `look`, from which the web app picks the movement. `kind`
    = the kind of training, for a theme that gives each its own colours."""
    return {"state": state, "kind": kind, "tag": tag, "title": title, "meta": meta, "short": short or meta, "href": href,
            "button": button, "quick": quick or WEEK, "picture": picture, "look": look}


def _open(s: PlannedSession, library: dict[str, Exercise], tag: str = "Today") -> dict[str, Any]:
    time = _time(s.minutes)
    exercises = [{"name": library[x["id"]].name if x["id"] in library else x.get("name", x["id"]),
                  "pattern": (library[x["id"]].pattern if x["id"] in library else "") or ""}
                 for x in s.content.get("exercises") or []]
    look = {"kind": s.kind, "sport": s.sport or "", "title": s.title, "exercises": exercises}
    if s.kind in ("endurance", "other"):  # looked at, not started: the clock runs on the watch
        href = f"#/workout/{s.slug}"
        what, button, quick = sports.label(s.sport or "").capitalize(), "Open workout", "Open"
        start = href
    else:
        n = len(exercises)
        stretch = s.kind == "mobility"
        what = f"{n} {'stretch' if stretch else 'exercise'}{'' if n == 1 else 'es' if stretch else 's'}"
        button, quick = "Start stretching" if stretch else "Start session", "Start"
        href, start = f"#/preview/{s.slug}", f"#/session/{s.slug}"
    return _entry("open", tag, s.title, kind=s.kind, meta=" · ".join(x for x in (time, what) if x), short=time, href=href,
                  button={"label": button, "href": start},
                  quick={"label": quick, "sub": s.title, "href": start, "starts": True},
                  picture="|".join([s.kind, look["sport"], s.title, *(x["pattern"] or x["name"] for x in exercises[:1])]),
                  look=look)


def _own(a: dict[str, Any]) -> dict[str, Any]:
    time = _time(a["minutes"])
    return _entry("own", "Today", a["title"], kind="other", meta=" · ".join(x for x in (a["time"], time) if x),
                  picture=f"other||{a['title']}", look={"kind": "other", "sport": "", "title": a["title"], "exercises": []})


def _done(s: PlannedSession, after: PlannedSession | None, day: dt.date, has_result: bool) -> dict[str, Any]:
    screen = plan_svc._detail(s, has_result)
    return _entry("done", "Done today", s.title, kind=s.kind, meta=_next(after, day), short=_next(after, day, title=False),
                  button={"label": "See summary" if screen == "done" else "Look at it again",
                          "href": f"#/{screen}/{s.slug}" if screen else TRAINING},
                  picture="done")


def _rest(after: PlannedSession | None, day: dt.date, in_order: bool = False) -> dict[str, Any]:
    """`in_order`: without fixed days, everything of this week is done."""
    if after is None:
        return _entry("empty", "Sport", "Nothing planned", meta="Open the app to plan",
                      button={"label": "Open Sport", "href": TRAINING}, picture="unknown")
    screen = "workout" if after.kind in ("endurance", "other") else "preview"
    if in_order:
        return _entry("rest", "This week", "All done", meta=f"Next week: {after.title}", short="Next week",
                      button={"label": "See next week", "href": "#/plan/1"}, picture="rest")
    return _entry("rest", "Today", "Rest day", meta=_next(after, day), short=_next(after, day, title=False),
                  button={"label": "See next session", "href": f"#/{screen}/{after.slug}"}, picture="rest")


def _time(minutes: int | None) -> str:
    return fmt.hours_minutes(minutes).replace(" h 0 min", " h") if minutes else ""


def _next(after: PlannedSession | None, day: dt.date, title: bool = True) -> str:
    if after is None:
        return ""
    away = (after.date - day).days
    when = "tomorrow" if away == 1 else fmt.wd(after.date) if away < 7 else fmt.day_month(after.date)
    return f"Next: {when}, {after.title}" if title else f"Next: {when}"

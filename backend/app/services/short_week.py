"""Weeks with less time than planned: what a change costs, and where the work of a lost day goes.

The program is one normal week that repeats. When a week is shorter, the work of the lost days should move to the
days that remain instead of being deleted. Three paths use this module:

- The coach (chat and MCP) adapts the week itself with propose_week_plan. `compare` puts the week before and after
  next to each other; what is in no other session any more must be named in `left_out`, so nothing disappears
  silently and the user sees the price of the short week on the card. Which workout matters most stays the coach's
  decision (ai/prompts/guidelines.txt), it is not a rule here.
- What the user takes off a week by hand (a workout deleted with its week adapted, days off): `fit` does the same to the
  sessions as they stand.
- A program with dated exceptions (a trip) is filled without an AI call: `place` moves the lost workouts to free days
  of the same week, else keeps the essentials: one hard endurance session, and a few sets for each muscle group that
  would otherwise go a week without training (Spiering 2021: little volume keeps strength and fitness).
"""
from __future__ import annotations

import datetime as dt
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from sqlalchemy.orm import Session

from app.models import PlannedSession, User
from app.services import clock, fmt

Row = dict[str, Any]
# Trained along with these in presses and pulls: a week without their own exercises is not a week without them.
ALONG = {"Arms": {"Chest", "Upper back", "Shoulders"}}
CARRIED_SETS = 2           # sets of an exercise carried over into another session
CARRIED_EXERCISES = 3      # at most this many more in one session
MINUTES_PER_EXERCISE = 6   # what two sets with their rest take


def _row(s: PlannedSession) -> Row:
    return {"id": s.id, "date": s.date, "kind": s.kind, "sport": s.sport or "", "title": s.title, "minutes": s.minutes,
            "summary": s.summary, "content": s.content or {}}


def _is_hard(r: Row) -> bool:
    from app.services import planning
    return r["kind"] == "endurance" and planning._hard(r["content"].get("steps", []))


def _groups(db: Session, rows: list[Row]) -> set[str]:
    from app.services import planning
    return {g for g, n in planning._sets_by_group(db, rows).items() if n > 0}


def _untrained(db: Session, lost: Row, week: list[Row]) -> set[str]:
    """The muscle groups of a lost gym session that no other session of the week trains."""
    there = _groups(db, week)
    return {g for g in _groups(db, [lost]) - there if not ALONG.get(g, set()) & there}


def _name(r: Row) -> str:
    return r["title"].strip().lower()


# ---- the coach's change: what it costs ---------------------------------------------------------------
@dataclass
class Change:
    """A proposed change of one week: the sessions that stay, the ones it replaces and the new ones."""

    kept: list[Row]
    replaced: list[Row]
    new: list[Row]

    @property
    def before(self) -> list[Row]:
        return self.kept + self.replaced

    @property
    def after(self) -> list[Row]:
        return self.kept + self.new


def compare(db: Session, user: User, args: Any, rows: list[Row]) -> Change:
    """What propose_week_plan would change. Only sessions that count stay: done, started or still to come; a missed
    or skipped one trains nothing."""
    from app.services import planning
    from app.services.plan import week_sessions

    today = clock.today()
    listed = {d.date for d in args.days if d.date >= today}
    kept, on_listed, replaced = [], [], []
    for s in week_sessions(db, user, args.week_start):
        open_ = s.status == "planned" and not planning._started(db, s)
        if open_ and s.date in listed:
            replaced.append(_row(s))
            continue
        if s.date in listed:
            on_listed.append(s)  # stays, and covers the same new row (without_kept)
        if s.status not in ("skipped", "moved") and not (open_ and s.date < today):
            kept.append(_row(s))
    return Change(kept, replaced, planning.without_kept(rows, on_listed))


def problems(db: Session, c: Change, left_out: list[Any]) -> list[str]:
    """Work of the replaced sessions that is in no session of the week any more and not named in `left_out`."""
    named = {x.workout.strip().lower() for x in left_out}
    out = []
    for r in c.replaced:
        if r["kind"] == "strength" and _name(r) not in named and (gone := _untrained(db, r, c.after)):
            out.append(f"{r['title']!r} ({fmt.wd(r['date'])}): no session of the week trains {', '.join(sorted(gone))} any more.")

    def fewer(what: str, pick: Callable[[Row], bool]) -> None:
        less = sum(map(pick, c.replaced)) - sum(map(pick, c.new))
        still = [_name(r) for r in c.new if pick(r)]
        gone = []
        for r in c.replaced:
            if pick(r) and _name(r) in still:
                still.remove(_name(r))  # moved or shortened under its name
            elif pick(r):
                gone.append(r)
        if less - sum(_name(r) in named for r in gone) > 0:
            open_ = [f"{r['title']!r} ({fmt.wd(r['date'])})" for r in gone if _name(r) not in named]
            out.append(f"{less} {what} fewer than planned: {', '.join(open_)}.")

    fewer("hard endurance session(s)", _is_hard)
    fewer("easy endurance session(s)", lambda r: r["kind"] == "endurance" and not _is_hard(r))
    return out


def left_out_view(c: Change, left_out: list[Any]) -> list[dict[str, str]]:
    """What the card lists as left out: only workouts that were planned, each once, in the plan's own words."""
    titles = {_name(r): r["title"] for r in c.replaced}
    out = {}
    for x in left_out:
        if (key := x.workout.strip().lower()) in titles:
            out[key] = {"workout": titles[key], "why": x.why.strip()}
    return list(out.values())


def load_text(c: Change) -> str:
    """The week's load before and after in one line, only what changes: "Gym sets 32 → 24, cardio 150 → 105 min"."""
    def sets(rows: list[Row]) -> int:
        return sum(int(x.get("sets") or 0) for r in rows if r["kind"] == "strength" for x in r["content"].get("exercises", []))

    def cardio(rows: list[Row]) -> int:
        return sum(r["minutes"] or 0 for r in rows if r["kind"] == "endurance")

    parts = []
    if (a := sets(c.before)) != (b := sets(c.after)):
        parts.append(f"gym sets {a} → {b}")
    if (a := cardio(c.before)) != (b := cardio(c.after)):
        parts.append(f"cardio {a} → {b} min")
    text = ", ".join(parts)
    return text[:1].upper() + text[1:]


# ---- sessions taken off a week by hand (no AI) -------------------------------------------------------------
def fit(db: Session, user: User, lost: list[PlannedSession], days: list[dt.date], off: set[dt.date]) -> list[dict[str, Any]]:
    """Fit the lost sessions into the rest of their week. `days` are the days from today on, `off` those that take
    nothing. Sessions done or running count, but stay as they are, and so does their day. Returns for every lost session
    where its work is now: {"session", "to": its new day or None, "instead": the session it took the place of,
    "into": the sessions that took its most important exercises}. One without a new day is still there: the caller
    deletes it."""
    from app.services import planning, programs
    from app.services import profile as profile_svc
    from app.services.plan import week_sessions

    rows, open_, taken, gone = [], {}, set(off), {s.id for s in lost}
    for s in week_sessions(db, user, clock.monday(lost[0].date)):
        if s.id in gone or s.status in ("skipped", "moved"):
            continue
        if s.status == "planned" and not planning._started(db, s):
            if s.date < days[0]:
                continue  # missed: trains nothing
            open_[s.id] = s
        elif s.kind != "mobility":
            taken.add(s.date)
        rows.append(_row(s))
    p, prof = programs.active(db, user), profile_svc.get_profile(db, user)
    after = {r["id"]: r for r in place(db, user, rows, [_row(s) for s in lost], [d for d in days if d not in taken], set(),
                                       (prof.availability if prof else {}) or {},
                                       max(1, (p.data.get("rest_days_per_week") or 0) if p else 0), one_hard=False)}
    replaced = {s.date: s for i, s in open_.items() if i not in after}
    hosts = {s: {x["id"] for x in after[i]["content"].get("exercises", [])} - {x["id"] for x in (s.content or {}).get("exercises", [])}
             for i, s in open_.items() if i in after and after[i]["content"] != (s.content or {})}
    out = []
    for s in lost:
        new = after.get(s.id)
        mine = {x["id"] for x in (s.content or {}).get("exercises", [])}
        out.append({"session": s, "to": new["date"] if new else None, "instead": replaced.get(new["date"]) if new else None,
                    "into": [] if new else [h for h, more in hosts.items() if more & mine]})
        if new:
            s.date, s.summary = new["date"], new["summary"]
    for s in replaced.values():
        db.delete(s)
    for s in hosts:
        s.minutes, s.summary, s.content = (after[s.id][k] for k in ("minutes", "summary", "content"))
    return out


# ---- a program week with dated exceptions (no AI) -------------------------------------------------------
def place(db: Session, user: User, rows: list[Row], lost: list[Row], free: list[dt.date], easy: set[dt.date],
          avail: dict[str, Any], rest_days: int, one_hard: bool) -> list[Row]:
    """The week with the lost gym and endurance workouts put back as well as the days allow. `free` are the days
    that may take something, `easy` those among them without leg strength or hard work, `rest_days` how many days of
    the week stay without training; `one_hard` is a gentle first week (at most one hard session)."""
    from app.services import importance, planning

    rated = importance.levels(db, user)
    week = list(rows)
    own = {d: planning.own_on(db, user, d) for d in free}
    waiting = [r for r in lost if r["kind"] != "mobility"]

    def limit(d: dt.date) -> int:
        return int((avail.get(fmt.wd(d)) or {}).get("minutes") or 0) or planning.MAX_DAY_MINUTES

    def used(d: dt.date) -> int:
        return sum(r["minutes"] or 0 for r in week if r["date"] == d)

    def training_days() -> set[dt.date]:
        return {r["date"] for r in week if r["kind"] != "mobility"}

    def loads_legs(r: Row) -> bool:
        return r["kind"] == "strength" and bool(planning.LEGS & _groups(db, [r]))

    def fits(r: Row, d: dt.date) -> bool:
        return (not (d in easy and (loads_legs(r) or _is_hard(r)))
                and not (_is_hard(r) and any(a["intensity"] == "hard" for a in own[d])))

    def needed(r: Row) -> bool:
        return bool(_untrained(db, r, week)) if r["kind"] == "strength" else _is_hard(r) and not any(map(_is_hard, week))

    def clash(r: Row, d: dt.date) -> bool:
        """The day before or after is as demanding for the same thing: hard work next to hard, a group twice."""
        near = [x for x in week if abs((x["date"] - d).days) == 1]
        if r["kind"] == "strength":
            mine = _groups(db, [r])
            return any(mine & _groups(db, [x]) for x in near if x["kind"] == "strength")
        return _is_hard(r) and any(_is_hard(x) or loads_legs(x) for x in near)

    # 1. A whole workout moves to a day without training; first the ones the week cannot do without.
    for r in sorted(waiting, key=lambda r: not needed(r)):
        if _is_hard(r) and one_hard and any(map(_is_hard, week)):
            continue
        if len(training_days()) >= 7 - rest_days:
            break
        options = [d for d in free if d not in training_days() and (not avail or (avail.get(fmt.wd(d)) or {}).get("on"))
                   and fits(r, d) and used(d) + r["minutes"] <= limit(d) and (needed(r) or not clash(r, d))]
        if options:
            day = min(options, key=lambda d: (clash(r, d), abs((d - r["date"]).days), d))
            week.append({**r, "date": day, "summary": f"Moved here from {fmt.wd_long(r['date'])}. {r['summary']}".strip()})
            waiting = [x for x in waiting if x is not r]

    # 2. No day left for the week's only hard session: it takes the place of an easy one.
    for r in waiting:
        if not (_is_hard(r) and needed(r)):
            continue
        easy_ones = [x for x in week if x["kind"] == "endurance" and x["date"] in own and fits(r, x["date"])
                     and used(x["date"]) - x["minutes"] + r["minutes"] <= limit(x["date"])]
        if easy_ones:
            out = min(easy_ones, key=lambda x: (x["sport"] != r["sport"], clash(r, x["date"]), x["minutes"]))
            at = next(i for i, x in enumerate(week) if x is out)
            week[at] = {**r, "date": out["date"], "summary": f"In place of {out['title']}: the key session of a short week. {r['summary']}".strip()}

    # 3. Muscle groups nobody trains now: the lost session's first exercise for each (the coach's
    # key ones before the others) joins another gym session.
    added: dict[int, int] = {}
    for r in waiting:
        if r["kind"] != "strength":
            continue
        for x in sorted(r["content"].get("exercises", []), key=lambda x: -importance.RANK[rated.get(x["id"], "normal")]):
            one = {**r, "content": {"exercises": [x]}}
            if not _untrained(db, one, week):
                continue
            hosts = [i for i, h in enumerate(week) if h["kind"] == "strength" and h["content"].get("exercises")
                     and h["date"] in own and fits(one, h["date"]) and added.get(i, 0) < CARRIED_EXERCISES
                     and used(h["date"]) + MINUTES_PER_EXERCISE <= limit(h["date"])]
            if not hosts:
                continue
            i = min(hosts, key=lambda i: (added.get(i, 0), week[i]["date"]))
            sets = min(int(x.get("sets") or 1), CARRIED_SETS)
            x = {k: v for k, v in x.items() if k != "superset"}  # its partner does not come along
            entry = {**x, "sets": sets}
            if "hold" in x:
                entry["hold"] = planning.hold_text(sets, x.get("seconds"), x.get("reps"))
            elif x.get("per_set"):
                entry = planning.with_sets(x, planning.set_list(x)[:sets])
            h = week[i]
            note = "" if added.get(i) else f"With the most important of {r['title']}, which has no day this week. "
            week[i] = {**h, "minutes": h["minutes"] + MINUTES_PER_EXERCISE, "summary": note + h["summary"],
                       "content": {**h["content"], "exercises": [*h["content"]["exercises"], entry]}}
            added[i] = added.get(i, 0) + 1
    return sorted(week, key=lambda r: r["date"])

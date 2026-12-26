"""The sports the app knows (data/seed/sports.json): one list for logging by hand, own activities, icons, the plan, the
Swiss minutes and the calories handed to Health Connect. The web app has its part of it as js/utils/sports-list.js, written
by scripts/build_sports.py; js/utils/sports.js reads a text the same way as `find`.

A user can add sports of their own (`users.sports`, the Sports library under Me). What was done of one carries what counts
of it in its metrics (`own_sport`), so it stays right when that sport is changed or deleted later."""
import json
import re
from functools import cache
from pathlib import Path
from typing import Any

from sqlalchemy.orm import Session

from app.models import Activity, User

OWN = "own-"  # how the key of a user's own sport starts
EFFORT = {"light": 3.0, "medium": 5.0, "hard": 7.0}  # METs: like an easy walk, like doubles tennis, like football
OTHER_WORKOUT = 58  # ExerciseSessionType of Health Connect
FILE = Path(__file__).resolve().parents[3] / "data" / "seed" / "sports.json"


@cache
def all_sports() -> dict[str, dict[str, Any]]:
    return {s["key"]: s for s in json.loads(FILE.read_text(encoding="utf-8"))["sports"]}


def get(key: str | None) -> dict[str, Any] | None:
    return all_sports().get(key or "")


def _hit(word: str, text: str) -> bool:
    """`text` starts with a space and has single spaces. "*ball" is found anywhere, "=ski" only as a whole word, the
    others as the start of a word."""
    if word[0] == "*":
        return word[1:] in text
    return f" {word[1:]} " in f"{text} " if word[0] == "=" else f" {word}" in text


def _clean(text: str | None) -> str:
    return " " + " ".join(re.sub(r"[^\w]|_", " ", (text or "").lower()).split())


def find(text: str | None, mine: list[dict[str, Any]] | None = None) -> dict[str, Any] | None:
    """The sport a text names, "Snowboard with Anna" or "beach_volleyball"; the longest hit wins, then the first.
    `mine`: the user's own sports, which come first."""
    clean = _clean(text)
    best, length = None, 0
    for s in [*(mine or []), *all_sports().values()]:
        n = max((len(w.lstrip("*=")) for w in s["words"] if _hit(w, clean)), default=0)
        if n > length:
            best, length = s, n
    return best


def of(a: Activity, planned_sport: str | None = "") -> dict[str, Any] | None:
    """The sport of something done: what was chosen, what the watch says, else what its title says."""
    if mine := (a.metrics or {}).get("own_sport"):
        return mine
    said = str((a.metrics or {}).get("sport") or "")
    return get(said) or get(planned_sport) or find(said) or find(a.title)


def known(sport: str | None, title: str) -> dict[str, Any] | None:
    """The sport of a planned or logged session; none for a user's own one, whatever its name sounds like."""
    return get(sport) or (None if (sport or "").startswith(OWN) else find(title))


def label(sport: str) -> str:
    """"beach_volleyball" and "own-beach-volleyball" -> "beach volleyball"."""
    return sport.removeprefix(OWN).replace("_", " ").replace("-", " ").strip()


def alike(a: dict[str, Any] | None, b: dict[str, Any] | None) -> bool:
    """The same sport, also when a watch knows only its bigger brother (a ski day for a snowboard one)."""
    return bool(a and b) and a.get("like", a["key"]) == b.get("like", b["key"])


def moving(a: Activity) -> float:
    """How much of the time one really moves: a day of skiing is mostly lifts."""
    s = of(a)
    return s.get("part", 1.0) if s else 1.0


# ---- the user's own ----------------------------------------------------------------------------------------------
def own(user: User) -> list[dict[str, Any]]:
    """The user's own sports, in the shape of the list."""
    return [_facts(s) for s in user.sports if not s.get("hidden")]


def chosen(user: User, key: str | None, title: str) -> dict[str, Any] | None:
    """What was picked from the list or the user's own sports, else what the title says."""
    mine = own(user)
    return get(key) or next((s for s in mine if s["key"] == key), None) or find(title, mine)


def _facts(s: dict[str, Any]) -> dict[str, Any]:
    return {"key": s["key"], "name": s["name"], "kind": s["kind"], "met": EFFORT[s["effort"]], "health": OTHER_WORKOUT,
            "words": [_clean(s["name"]).strip()]}


def view(db: Session, user: User) -> dict[str, Any]:
    """The user's own sports (deleted ones as `hidden`: what was done of them keeps its icon) and roughly how many active
    kcal an hour of each sport takes, at `kg`: the user's weight, 0 = not known, then for 70."""
    from app.services import body_weight, health_export  # late: they import this module

    m = body_weight.latest(db, user)
    kg = m.value if m else 0
    every = [*all_sports().values(), *(_facts(s) for s in user.sports)]
    return {"own": user.sports, "kg": kg, "kcal": {s["key"]: health_export.active_kcal(s["kind"], s["key"], 1, kg or 70, known=s) for s in every}}


def save_own(db: Session, user: User, body: Any, key: str | None = None) -> dict[str, Any]:
    name = " ".join(body.name.split())
    said = _clean(name)
    if not said.strip():
        raise ValueError("Give the sport a name.")
    if any(said in (_clean(s["name"]), _clean(s["de"])) for s in all_sports().values()):
        raise ValueError(f"{name} is in the library already.")
    if any(said == _clean(s["name"]) and s["key"] != key and not s.get("hidden") for s in user.sports):
        raise ValueError(f"You have a sport called {name} already.")
    if key is None:
        base = (OWN + re.sub(r"\W+", "-", said.strip()))[:28].rstrip("-")
        taken = {s["key"] for s in user.sports}
        key = next(k for k in (base, *(f"{base}-{n}" for n in range(2, 99))) if k not in taken)
    elif not any(s["key"] == key and not s.get("hidden") for s in user.sports):
        raise LookupError(key)
    entry = {"key": key, "name": name, "kind": body.kind, "icon": body.icon, "effort": body.effort}
    if any(s["key"] == key for s in user.sports):
        user.sports = [entry if s["key"] == key else s for s in user.sports]
    else:
        user.sports = [*user.sports, entry]
    db.commit()
    return view(db, user)


def delete_own(db: Session, user: User, key: str) -> dict[str, Any]:
    if not any(s["key"] == key for s in user.sports):
        raise LookupError(key)
    user.sports = [{**s, "hidden": True} if s["key"] == key else s for s in user.sports]
    db.commit()
    return view(db, user)


def restore_own(db: Session, user: User, key: str) -> dict[str, Any]:
    """Undo of a delete."""
    mine = next((s for s in user.sports if s["key"] == key), None)
    if mine is None:
        raise LookupError(key)
    if any(_clean(s["name"]) == _clean(mine["name"]) and s["key"] != key and not s.get("hidden") for s in user.sports):
        raise ValueError(f"You have a sport called {mine['name']} already.")
    user.sports = [{k: v for k, v in s.items() if k != "hidden"} if s["key"] == key else s for s in user.sports]
    db.commit()
    return view(db, user)

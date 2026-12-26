"""The sports the app knows (data/seed/sports.json): one list for logging by hand, own activities, icons, the plan, the
Swiss minutes and the calories handed to Health Connect. The web app has its part of it as js/utils/sports-list.js, written
by scripts/build_sports.py; js/utils/sports.js reads a text the same way as `find`."""
import json
import re
from functools import cache
from pathlib import Path
from typing import Any

from app.models import Activity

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


def find(text: str | None) -> dict[str, Any] | None:
    """The sport a text names, "Snowboard with Anna" or "beach_volleyball"; the longest hit wins, then the first."""
    clean = " " + " ".join(re.sub(r"[^\w]|_", " ", (text or "").lower()).split())
    best, length = None, 0
    for s in all_sports().values():
        n = max((len(w.lstrip("*=")) for w in s["words"] if _hit(w, clean)), default=0)
        if n > length:
            best, length = s, n
    return best


def of(a: Activity, planned_sport: str | None = "") -> dict[str, Any] | None:
    """The sport of something done: what was chosen, what the watch says, else what its title says."""
    said = str((a.metrics or {}).get("sport") or "")
    return get(said) or get(planned_sport) or find(said) or find(a.title)


def alike(a: dict[str, Any] | None, b: dict[str, Any] | None) -> bool:
    """The same sport, also when a watch knows only its bigger brother (a ski day for a snowboard one)."""
    return bool(a and b) and a.get("like", a["key"]) == b.get("like", b["key"])


def moving(a: Activity) -> float:
    """How much of the time one really moves: a day of skiing is mostly lifts."""
    s = of(a)
    return s.get("part", 1.0) if s else 1.0

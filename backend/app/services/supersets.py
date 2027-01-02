"""Supersets: two or three exercises of a gym session done in turns, without a rest until the round is over.

Only a mark says what belongs together: exercises next to each other with the same number under `superset`, in a
planned session as in a program's workout. Every exercise keeps its own sets, weights, logs and targets, so weights,
caps and progress know nothing of it. Whatever changes a list (an exercise removed, left out for missing equipment,
carried to another day) puts the marks right with `tidy`; the screens cope with sets that differ in a block."""
from __future__ import annotations

from collections.abc import Sequence
from itertools import groupby
from typing import Any

MOST = 3  # exercises in one superset


def blocks(marks: Sequence[int | None]) -> list[list[int]]:
    """The places that stand together under one mark, in order. One alone is a block of one."""
    out = []
    for mark, places in groupby(range(len(marks)), key=lambda i: marks[i]):
        if mark:
            out.append(list(places))
    return out


def tidy(items: list[dict[str, Any]], kind: str = "strength") -> list[dict[str, Any]]:
    """The same exercises with marks that hold: numbered 1, 2, ... in order, none on an exercise that stands alone, at
    most three together, and none outside the gym (stretches run one after the other)."""
    out = [{k: v for k, v in x.items() if k != "superset"} for x in items]
    n = 0
    for block in blocks([x.get("superset") for x in items]) if kind == "strength" else []:
        for part in (block[i:i + MOST] for i in range(0, len(block), MOST)):
            if len(part) > 1:
                n += 1
                for i in part:
                    out[i]["superset"] = n
    return out


def problem(marks: Sequence[int | None]) -> str | None:
    """What is wrong with the marks the coach sent, or None."""
    found = blocks(marks)
    seen = [marks[b[0]] for b in found]
    for b in found:
        mark = marks[b[0]]
        if seen.count(mark) > 1:
            return f"superset {mark}: its exercises must stand next to each other in the list"
        if not 2 <= len(b) <= MOST:
            return f"superset {mark}: it has {len(b)} exercise{'s' if len(b) > 1 else ''}; give 2 or {MOST} the same number"
    return None


def uneven(items: Sequence[Any]) -> list[str]:
    """The ids of the first superset whose exercises do not have the same number of sets (AI plans only)."""
    for b in blocks([x.superset for x in items]):
        if len({items[i].sets for i in b}) > 1:
            return [items[i].exercise for i in b]
    return []


def mark(x: dict[str, Any]) -> dict[str, int]:
    """Its mark, to add to a copy or a summary of this exercise."""
    return {"superset": x["superset"]} if x.get("superset") else {}

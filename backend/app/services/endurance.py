"""Plan against what was done for one recorded endurance workout. Pure functions, no database.

Works on the stored 10-s curve of a recording (`metrics["curve"]`, integrations/workout_metrics.py) and the
planned steps. The hard parts of the plan (zone 4 and up) are looked for first in the laps the user made with
the lap button (or the rest laps of a device workout), then where the clock on the phone ran them, then in the data itself: the best windows of the
planned length in power (a ride with a power meter), else heart rate, else speed. Every interval found gets
its numbers and whether it reached the planned zone (power against FTP on a ride, else the heart-rate zones).

Only these summary numbers ever reach the coach; the curve stays in the app.
"""

from __future__ import annotations

import datetime as dt
from statistics import median
from typing import Any

HARD_ZONE = 4
POWER_FLOORS = (0.0, 0.55, 0.75, 0.90, 1.05)  # floors of zones 1-5 as a share of FTP (Coggan, as in workout_metrics)
# heart rate trails the effort: an interval's zone is judged on the heart rate of its second half


def _vals(xs: list[Any]) -> list[float]:
    return [x for x in xs if x is not None]


def _mean(xs: list[Any]) -> float | None:
    v = _vals(xs)
    return sum(v) / len(v) if v else None


def _zone(value: float | None, floors: list[float]) -> int | None:
    if value is None or not floors:
        return None
    return max(1, sum(1 for f in floors if value >= f))


def _signal(curve: dict[str, Any], sport: str) -> tuple[str, list[Any]]:
    """Which stream shows effort best: power on a ride when it is mostly recorded, else heart rate, else speed."""
    power = curve.get("power") or []
    if sport == "ride" and power and len([p for p in power if p]) >= 0.5 * len(power):
        return "power", power
    if curve.get("hr"):
        return "hr", curve["hr"]
    if curve.get("speed_kmh"):
        return "speed", curve["speed_kmh"]
    return "", []


def _groups(steps: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The hard steps of the plan grouped by length, in order: [{minutes, zone, count}]."""
    out: list[dict[str, Any]] = []
    for s in steps:
        if (s.get("zone") or 0) < HARD_ZONE or not s.get("minutes"):
            continue
        g = next((g for g in out if g["minutes"] == s["minutes"]), None)
        if g:
            g["count"] += 1
            g["zone"] = max(g["zone"], s["zone"])
        else:
            out.append({"minutes": s["minutes"], "zone": s["zone"], "count": 1})
    return out


def _from_laps(laps: list[dict[str, Any]], minutes: float, count: int, signal: list[Any], step: int,
               taken: list[tuple[int, int]]) -> list[tuple[int, int]]:
    secs = minutes * 60
    fits = [lap for lap in laps if not lap.get("rest") and abs(lap["duration_s"] - secs) <= max(20, 0.15 * secs)]
    if any(lap.get("manual") for lap in fits):
        fits = [lap for lap in fits if lap.get("manual")]
    windows = []
    for lap in fits:
        a = lap["at_s"] // step
        b = max(a + 1, (lap["at_s"] + lap["duration_s"]) // step)
        if not any(a < tb and ta < b for ta, tb in taken):
            windows.append((a, b))
    windows.sort(key=lambda w: _mean(signal[w[0]:w[1]]) or 0, reverse=True)
    return sorted(windows[:count])


def phone_laps(metrics: dict[str, Any]) -> list[dict[str, Any]]:
    """The hard parts the phone's clock ran (`phone_intervals`: time of day and length) as laps of this recording, in its
    own seconds: a pause of the watch is not in them."""
    if not metrics.get("started_at"):
        return []
    start = dt.datetime.fromisoformat(metrics["started_at"])

    def place(at: dt.datetime) -> int:
        seconds = (at - start).total_seconds()
        for p in metrics.get("pauses") or []:
            if seconds <= p["at_s"]:
                break
            seconds = max(p["at_s"], seconds - p["s"])
        return max(0, round(seconds))

    out = []
    for i in metrics.get("phone_intervals") or []:
        at = dt.datetime.fromisoformat(i["at"])
        a, b = place(at), place(at + dt.timedelta(seconds=i["s"]))
        if b > a:
            out.append({"at_s": a, "duration_s": b - a})
    return out


def _detect(signal: list[Any], minutes: float, count: int, step: int, kind: str,
            taken: list[tuple[int, int]]) -> list[tuple[int, int]]:
    k = max(1, round(minutes * 60 / step))
    vals = _vals(signal)
    if len(signal) < k or not vals:
        return []
    base = median(vals)
    floor = base + 4 if kind == "hr" else base * 1.08  # a hard block stands out from the rest of the workout
    scores = []
    for i in range(len(signal) - k + 1):
        part = _vals(signal[i:i + k])
        if len(part) >= 0.7 * k:
            scores.append((sum(part) / len(part), i))
    scores.sort(reverse=True)
    picked: list[tuple[int, int]] = []
    for score, i in scores:
        if len(picked) >= count or score < floor:
            break
        if any(i < b and a < i + k for a, b in taken + picked):
            continue
        picked.append((i, i + k))
    return sorted(picked)


def _measure(curve: dict[str, Any], a: int, b: int, step: int, *, sport: str, ftp: float | None,
             floors: list[int] | None, planned_zone: int) -> dict[str, Any]:
    hr, power, speed = curve.get("hr") or [], curve.get("power") or [], curve.get("speed_kmh") or []
    out: dict[str, Any] = {"start_min": round(a * step / 60, 1), "duration_s": (b - a) * step}
    avg_hr, late_hr = _mean(hr[a:b]), _mean(hr[a + (b - a) // 2:b])
    if avg_hr:
        out["avg_hr"] = round(avg_hr)
        out["max_hr"] = round(max(_vals(hr[a:b])))
        minute = max(1, round(60 / step))
        after = _vals(hr[b + minute - 1:b + minute + 1])  # about 60 s after the end
        end = _vals(hr[max(a, b - max(1, 20 // step)):b])
        if after and end:
            out["hr_drop_60s"] = round(sum(end) / len(end) - sum(after) / len(after))
    avg_power = _mean(power[a:b]) if power else None
    if avg_power:
        out["avg_power"] = round(avg_power)
    avg_speed = _mean(speed[a:b]) if speed else None
    if avg_speed and sport in ("run", "walk", "hike"):
        out["pace_s_km"] = round(3600 / avg_speed)
    elif avg_speed:
        out["avg_speed_kmh"] = round(avg_speed, 1)

    reached, close = None, False
    if avg_power and ftp and sport == "ride":
        edges = [f * ftp for f in POWER_FLOORS]
        reached = _zone(avg_power, edges)
        if reached is not None and planned_zone <= 5 and reached < planned_zone:
            close = avg_power >= 0.95 * edges[planned_zone - 1]
    elif late_hr and floors:
        reached = _zone(late_hr, list(floors))
        if reached is not None and reached < planned_zone:
            close = late_hr >= floors[planned_zone - 1] - 5
    if reached is not None:
        out["zone_reached"] = min(reached, 5)
        out["result"] = "reached" if reached >= planned_zone else "close" if close else "below"
    return out


def analyse(metrics: dict[str, Any], steps: list[dict[str, Any]], *, sport: str, ftp: float | None) -> dict[str, Any]:
    """Plan against done for one recording. `sport` is what was done (run, ride, ...). {} without a curve."""
    curve = metrics.get("curve") or {}
    if not curve:
        return {}
    step = curve.get("step_s", 10)
    kind, signal = _signal(curve, sport)
    floors = metrics.get("hr_zone_floors")
    laps = metrics.get("laps") or []
    phone = phone_laps(metrics)
    if phone and not any(lap.get("manual") or lap.get("rest") for lap in laps):
        laps = []  # the watch counted kilometres: they only look like intervals by chance
    length = max((len(line) for name, line in curve.items() if name != "step_s"), default=0) * step
    phone = [lap for lap in phone if lap["at_s"] + lap["duration_s"] <= length + step]
    out: dict[str, Any] = {"signal": kind}
    intervals: list[dict[str, Any]] = []
    taken: list[tuple[int, int]] = []
    sources = set()
    for g in _groups(steps):
        windows = _from_laps(laps, g["minutes"], g["count"], signal, step, taken) if laps else []
        source = "laps"
        if not windows and phone:
            windows, source = _from_laps(phone, g["minutes"], g["count"], signal, step, taken), "phone"
        if not windows and signal:
            windows, source = _detect(signal, g["minutes"], g["count"], step, kind, taken), "detected"
        if windows:
            sources.add(source)
        taken += windows
        for a, b in windows:
            intervals.append({"planned_min": g["minutes"], "zone_planned": g["zone"],
                              **_measure(curve, a, b, step, sport=sport, ftp=ftp, floors=floors,
                                         planned_zone=g["zone"])})
        for _ in range(g["count"] - len(windows)):
            intervals.append({"planned_min": g["minutes"], "zone_planned": g["zone"], "result": "missing"})
    if intervals:
        intervals.sort(key=lambda i: (i.get("start_min") is None, i.get("start_min") or 0))
        for n, i in enumerate(intervals, 1):
            i["n"] = n
        out["intervals"] = intervals
        out["source"] = " and ".join(s for s in ("laps", "phone", "detected") if s in sources)
    return out

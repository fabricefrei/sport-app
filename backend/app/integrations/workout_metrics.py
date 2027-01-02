"""Per-workout summary numbers from decoded FIT data. Pure functions, no DB.

Only small summary numbers are returned, never the raw streams. Keys are
omitted when they cannot be computed.
"""

import bisect
import datetime as dt
import math

from app.integrations.fit import FitFile

MAX_GAP_S = 5  # longer gaps between records are pauses
CURVE_STEP_S = 10  # the stored curve: one averaged point per 10 s, for the app's chart and interval finder
_POWER_ZONE_EDGES = (0.55, 0.75, 0.90, 1.05, 1.20, 1.50)  # Coggan, fraction of FTP


def _resample(records: list[dict]) -> list[dict]:
    """1 Hz samples (hr, power, speed). Gaps up to 5 s are forward-filled, longer ones are pauses."""
    recs = {}
    for r in records:
        if r.get("timestamp") is not None:
            recs[r["timestamp"]] = r
    times = sorted(recs)
    samples, cur = [], {}
    for i, t in enumerate(times):
        cur.update({k: recs[t][k] for k in ("heart_rate", "power", "speed") if recs[t].get(k) is not None})
        gap = (times[i + 1] - t).total_seconds() if i + 1 < len(times) else 1
        fill = max(1, round(gap)) if gap <= MAX_GAP_S else 1
        samples.extend({"hr": cur.get("heart_rate"), "power": cur.get("power"),
                        "speed": cur.get("speed"), "t": t + dt.timedelta(seconds=k)} for k in range(fill))
        if gap > MAX_GAP_S:
            cur = {}
    return samples


def _curve(samples: list[dict]) -> dict | None:
    """10-s averages of heart rate, power and speed (km/h). A point is None where nothing was recorded.

    Only for the app's own screens and interval analysis; it never goes to the AI (ai/context.py)."""
    if len(samples) < 6 * CURVE_STEP_S:
        return None
    out: dict = {"step_s": CURVE_STEP_S}
    for key, name, scale, digits in (("hr", "hr", 1, 0), ("power", "power", 1, 0), ("speed", "speed_kmh", 3.6, 1)):
        points, seen = [], False
        for i in range(0, len(samples), CURVE_STEP_S):
            vals = [s[key] for s in samples[i:i + CURVE_STEP_S] if s[key] is not None]
            if vals:
                seen = True
                v = sum(vals) / len(vals) * scale
                points.append(round(v) if digits == 0 else round(v, digits))
            else:
                points.append(None)
        if seen:
            out[name] = points
    return out if len(out) > 1 else None


def _mean(values) -> float | None:
    values = list(values)
    return sum(values) / len(values) if values else None


def _normalized_power(power: list[float]) -> float | None:
    if len(power) < 300:
        return None
    csum = [0.0]
    for p in power:
        csum.append(csum[-1] + p)
    rolling = [(csum[i + 30] - csum[i]) / 30 for i in range(len(power) - 29)]
    return (sum(x**4 for x in rolling) / len(rolling)) ** 0.25


def _trimp(hrs: list[float], max_hr: float, rest: float = 60) -> float | None:
    if not hrs or max_hr <= rest:
        return None
    total = 0.0
    for hr in hrs:
        r = min(max((hr - rest) / (max_hr - rest), 0.0), 1.0)
        total += (1 / 60) * r * 0.64 * math.exp(1.92 * r)
    return total


def _zone_minutes(values: list[float], floors: list[float]) -> dict:
    out = {f"z{i + 1}": 0 for i in range(len(floors))}
    out["below"] = 0
    for v in values:
        zone = sum(1 for f in floors if v >= f)
        out[f"z{zone}" if zone else "below"] += 1
    return {k: round(n / 60, 1) for k, n in out.items()}


def _drift_pct(samples: list[dict]) -> float | None:
    if len(samples) < 20 * 60:
        return None
    half = len(samples) // 2
    for key in ("power", "speed"):
        ratios = []
        for part in (samples[:half], samples[half:]):
            pairs = [(s[key], s["hr"]) for s in part if s[key] is not None and s["hr"]]
            mean_out, mean_hr = _mean(p[0] for p in pairs), _mean(p[1] for p in pairs)
            if len(pairs) < half / 2 or not mean_out or not mean_hr:
                break
            ratios.append(mean_out / mean_hr)
        if len(ratios) == 2:
            return round((ratios[0] - ratios[1]) / ratios[0] * 100, 1)
    return None


def _intervals(laps: list[dict]) -> list[dict]:
    if not any(lap.get("intensity") == 1 for lap in laps):
        return []
    out = []
    for lap in laps:
        if lap.get("intensity") != 0:
            continue
        item = {"n": len(out) + 1}
        dur = lap.get("total_timer_time") or lap.get("total_elapsed_time")
        if dur is not None:
            item["duration_s"] = round(dur)
        for src, dst in (("avg_heart_rate", "avg_hr"), ("max_heart_rate", "max_hr"),
                         ("avg_power", "avg_power")):
            if lap.get(src) is not None:
                item[dst] = lap[src]
        if lap.get("avg_speed") is not None:
            item["avg_speed_kmh"] = round(lap["avg_speed"] * 3.6, 1)
        out.append(item)
    return out[:30]


def _lap_marks(laps: list[dict], samples: list[dict]) -> list[dict]:
    """Where each lap starts and how long it is, in seconds of recorded time (as the curve counts them), and
    whether the lap button made it (trigger 0). The analysis takes the numbers for a lap from the curve."""
    if not laps or not samples:
        return []
    times = [s["t"] for s in samples]
    out = []
    for lap in laps[:80]:
        start = lap.get("start_time")
        dur = lap.get("total_timer_time") or lap.get("total_elapsed_time")
        if not isinstance(start, dt.datetime) or not dur:
            continue
        i = bisect.bisect_left(times, start)
        out.append({"at_s": i, "duration_s": round(dur), "manual": lap.get("lap_trigger") == 0,
                    **({"rest": True} if lap.get("intensity") == 1 else {})})
    return out if len(out) > 1 else []


def _when(samples: list[dict]) -> dict:
    """When the recording began and its pauses (place in the curve's seconds, length): what tells the time of day of a
    place in the curve, for the intervals the phone timed (services/endurance.py)."""
    pauses = [{"at_s": i + 1, "s": round(gap) - 1} for i, (a, b) in enumerate(zip(samples, samples[1:], strict=False))
              if (gap := (b["t"] - a["t"]).total_seconds()) > MAX_GAP_S]
    return {"started_at": samples[0]["t"].isoformat(), **({"pauses": pauses} if pauses else {})}


def _elevation_gain(records: list[dict]) -> int | None:
    alts = [r["altitude"] for r in records if r.get("altitude") is not None]
    if not alts:
        return None
    ref, gain = alts[0], 0.0
    for a in alts[1:]:
        if a - ref >= 1:
            gain += a - ref
            ref = a
        elif ref - a >= 1:
            ref = a
    return round(gain)


def summarize(fit: FitFile, *, hr_zones: list[int] | None = None, ftp: float | None = None,
              max_hr: int | None = None) -> dict:
    out: dict = {}
    session = fit.sessions[0] if fit.sessions else {}
    samples = _resample(fit.records)
    hrs = [s["hr"] for s in samples if s["hr"]]
    powers = [s["power"] for s in samples if s["power"] is not None]

    duration = session.get("total_timer_time") or session.get("total_elapsed_time") or len(samples)
    if duration:
        out["duration_s"] = round(duration)
    distance = session.get("total_distance")
    if distance is None:
        dists = [r["distance"] for r in fit.records if r.get("distance") is not None]
        distance = dists[-1] - dists[0] if len(dists) > 1 else None
    if distance:
        out["distance_km"] = round(distance / 1000, 1)

    avg_hr = session.get("avg_heart_rate") or _mean(hrs)
    rec_max_hr = session.get("max_heart_rate") or (max(hrs) if hrs else None)
    if avg_hr:
        out["avg_hr"] = round(avg_hr)
    if rec_max_hr:
        out["max_hr"] = round(rec_max_hr)
    avg_power = session.get("avg_power") or _mean(powers)
    if avg_power:
        out["avg_power"] = round(avg_power)
    if session.get("max_power") or powers:
        out["max_power"] = round(session.get("max_power") or max(powers))

    np_ = None
    if powers:
        np_ = _normalized_power([s["power"] or 0 for s in samples])
    if np_:
        out["normalized_power"] = round(np_)
        if ftp:
            intensity = np_ / ftp
            out["intensity_factor"] = round(intensity, 2)
            out["tss"] = round(out.get("duration_s", 0) * np_ * intensity / (ftp * 3600) * 100, 1)
    if ftp and powers:
        edges = [e * ftp for e in _POWER_ZONE_EDGES]
        out["power_zone_minutes"] = _zone_minutes(powers, [0.0, *edges])
        out["power_zone_minutes"].pop("below")

    top_hr = max_hr or rec_max_hr
    if hrs and top_hr:
        load = _trimp(hrs, top_hr)
        if load is not None:
            out["hr_load"] = round(load, 1)
            out["hr_load_method"] = "trimp"
    if hrs and hr_zones:
        out["hr_zone_minutes"] = _zone_minutes(hrs, hr_zones)

    intervals = _intervals(fit.laps)
    if intervals:
        out["intervals"] = intervals
    else:
        drift = _drift_pct(samples)
        if drift is not None:
            out["hr_drift_pct"] = drift

    dur = out.get("duration_s")
    if avg_hr and dur:
        if np_:
            out["ef"] = round(np_ / avg_hr, 2)
        elif distance:
            out["ef"] = round(distance / dur * 60 / avg_hr, 2)
    curve = _curve(samples)
    if curve:
        out["curve"] = curve
        out.update(_when(samples))
    marks = _lap_marks(fit.laps, samples)
    if marks:
        out["laps"] = marks
    if hr_zones:
        out["hr_zone_floors"] = list(hr_zones)  # the zones this recording was measured against
    gain = _elevation_gain(fit.records)
    if gain is not None:
        out["elevation_gain_m"] = gain
    return out


SUMS = ("hr_zone_minutes", "power_zone_minutes")  # numbers that grow with the time
LOADS = ("tss", "hr_load", "zone5_s")


def cut(metrics: dict, seconds: int, distance_km: float | None, ftp: float | None = None) -> tuple[dict, float | None]:
    """The summary and distance of a recording that ran on after the training: only its first `seconds` count. Read again
    from the stored curve (10-s averages, so the highest values come out a little lower); without one the zones and the
    load shrink with the time."""
    whole = metrics.get("duration_s") or 0
    if not 0 < seconds < whole:
        return {**metrics, "duration_s": seconds}, distance_km
    curve = metrics.get("curve") or {}
    step = curve.get("step_s") or CURVE_STEP_S
    lines = {k: v for k, v in curve.items() if k != "step_s"}
    speed = [v or 0 for v in lines.get("speed_kmh", [])]
    share = sum(speed[:seconds // step]) / sum(speed) if sum(speed) else seconds / whole
    km = round(distance_km * share, 2) if distance_km is not None else None
    if not lines:
        out = dict(metrics, duration_s=seconds)
        out.update({k: {z: round(m * seconds / whole, 1) for z, m in metrics[k].items()} for k in SUMS if metrics.get(k)})
        out.update({k: round(metrics[k] * seconds / whole, 1) for k in LOADS if metrics.get(k) is not None})
        return out, km
    start, records = dt.datetime(2000, 1, 1, tzinfo=dt.UTC), []
    for i in range(min(seconds // step, max(map(len, lines.values())))):
        values = {name: line[i] / scale for name, line, scale in (
            ("heart_rate", lines.get("hr"), 1), ("power", lines.get("power"), 1), ("speed", lines.get("speed_kmh"), 3.6))
            if line and i < len(line) and line[i] is not None}
        if values:
            records.extend({**values, "timestamp": start + dt.timedelta(seconds=i * step + s)} for s in range(step))
    fresh = summarize(FitFile(records=records, sessions=[{"total_timer_time": seconds, "total_distance": km and km * 1000}]),
                      hr_zones=metrics.get("hr_zone_floors"), ftp=ftp)
    measured = {"avg_hr", "max_hr", "avg_power", "max_power", "normalized_power", "intensity_factor", "tss", "hr_load", "hr_drift_pct",
                "ef", "zone5_s", *SUMS}
    out = {**{k: v for k, v in metrics.items() if k not in measured}, **fresh,
           "curve": {"step_s": step, **{k: v[:seconds // step] for k, v in lines.items()}}}
    laps = [lap for lap in metrics.get("laps") or [] if lap["at_s"] + lap["duration_s"] <= seconds + step]
    for key in ("started_at", "pauses"):  # not those of the curve read again
        out.pop(key, None)
        if key in metrics:
            out[key] = metrics[key]
    if metrics.get("laps"):
        out["laps"] = laps
    if metrics.get("intervals"):
        out.pop("hr_drift_pct", None)  # says something on steady work only
        if len(laps) != len(metrics.get("laps") or []):
            out.pop("intervals")
    return out, km

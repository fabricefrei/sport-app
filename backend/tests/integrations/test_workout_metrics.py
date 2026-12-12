from datetime import UTC, datetime, timedelta

import pytest
from app.integrations.fit import FitFile
from app.integrations.workout_metrics import summarize

T0 = datetime(2026, 5, 1, 8, 0, tzinfo=UTC)


def rec(i, **kw):
    return {"timestamp": T0 + timedelta(seconds=i), **kw}


def test_steady_ride_tss():
    records = [rec(i, power=200, heart_rate=140, speed=8.0, distance=8.0 * i, altitude=100 + (i // 60) * 0.5)
               for i in range(3600)]
    out = summarize(FitFile(records=records), ftp=200, max_hr=180)
    assert out["duration_s"] == 3600
    assert out["normalized_power"] == 200 and out["avg_power"] == 200 and out["max_power"] == 200
    assert out["intensity_factor"] == 1.0 and out["tss"] == pytest.approx(100, abs=0.5)
    assert out["distance_km"] == 28.8
    assert out["power_zone_minutes"]["z4"] == 60.0 and out["power_zone_minutes"]["z1"] == 0
    assert out["hr_load_method"] == "trimp" and out["hr_load"] > 0
    assert out["ef"] == pytest.approx(1.43, abs=0.01)
    assert out["hr_drift_pct"] == 0.0
    assert out["elevation_gain_m"] == pytest.approx(30, abs=1)
    assert "hr_zone_minutes" not in out


def test_short_or_missing_data():
    out = summarize(FitFile(records=[rec(i, heart_rate=120) for i in range(120)]))
    assert "normalized_power" not in out and "tss" not in out and "hr_drift_pct" not in out
    assert out["avg_hr"] == 120 and "avg_power" not in out
    assert summarize(FitFile()) == {}


def test_hr_zones_and_pauses():
    # 10 min at 130 bpm, 10 min pause (no records), 10 min at 90 bpm
    records = [rec(i, heart_rate=130) for i in range(600)] + [rec(1200 + i, heart_rate=90) for i in range(600)]
    out = summarize(FitFile(records=records), hr_zones=[100, 120, 140, 160, 175])
    assert out["duration_s"] == 1200  # pause excluded
    assert out["hr_zone_minutes"] == {"z1": 0.0, "z2": 10.0, "z3": 0.0, "z4": 0.0, "z5": 0.0, "below": 10.0}


def test_irregular_recording_forward_fill():
    records = [rec(i * 4, power=100, heart_rate=130) for i in range(150)]  # 4 s smart recording
    out = summarize(FitFile(records=records))
    assert out["duration_s"] == pytest.approx(600, abs=4) and out["avg_power"] == 100 and out["normalized_power"] == 100


def test_drift():
    records = [rec(i, power=200, heart_rate=140 if i < 1500 else 147) for i in range(3000)]
    out = summarize(FitFile(records=records))
    assert out["hr_drift_pct"] == pytest.approx(4.8, abs=0.05)
    # speed fallback
    records = [rec(i, speed=8.0, heart_rate=140 if i < 1500 else 147) for i in range(3000)]
    assert summarize(FitFile(records=records))["hr_drift_pct"] == pytest.approx(4.8, abs=0.05)


def test_intervals():
    laps = [{"intensity": 2, "total_timer_time": 600.0, "avg_power": 150}]
    for _ in range(4):
        laps.append({"intensity": 0, "total_timer_time": 240.0, "avg_heart_rate": 170,
                     "max_heart_rate": 178, "avg_power": 300, "avg_speed": 10.0})
        laps.append({"intensity": 1, "total_timer_time": 120.0, "avg_power": 100})
    laps.append({"intensity": 3, "total_timer_time": 300.0})
    out = summarize(FitFile(laps=laps, records=[rec(i, power=200, heart_rate=150) for i in range(3000)]))
    assert len(out["intervals"]) == 4
    assert out["intervals"][1] == {"n": 2, "duration_s": 240, "avg_hr": 170, "max_hr": 178,
                                   "avg_power": 300, "avg_speed_kmh": 36.0}
    assert "hr_drift_pct" not in out
    # no rest laps -> no intervals
    assert "intervals" not in summarize(FitFile(laps=[{"intensity": 0, "total_timer_time": 600.0}] * 3))


def test_session_values_preferred():
    fit = FitFile(sessions=[{"total_timer_time": 1800.0, "total_distance": 10000.0,
                             "avg_heart_rate": 150, "max_heart_rate": 175}])
    out = summarize(fit)
    assert out["duration_s"] == 1800 and out["distance_km"] == 10.0
    assert out["avg_hr"] == 150 and out["max_hr"] == 175

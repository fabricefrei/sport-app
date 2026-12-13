import json

from app.ai.context import build_context

RAW = {
    "name": "Alex", "birthday": "1980-01-01", "location": "Zurich", "email": "x@y.z",
    "goal": "Be fit for hiking",
    "availability": [{"day": "mon", "on": True, "max_minutes": 60, "gps": [1, 2]}],
    "focus_notes": [{"kind": "focus", "text": "legs", "since": "2026-12-01", "user_name": "Alex"}],
    "own_activities": [{"title": "Football", "schedule": "weekly", "weekday": "tue", "minutes": 90,
                        "intensity": "hard", "loads": ["legs"], "gps_track": [[1, 2]]}],
    "weekly_sets": {"chest": 10, "legs": 12},
    "power_summary": {"ftp_w": 250, "avg_power_w": 180, "power_stream": [1, 2, 3]},
    "hr_summary": {"avg_hr": 140, "hr_samples": [140, 141], "max_hr": 180},
    "gps": [[47.1, 8.5]], "heart_rate_stream": [1, 2],
}


def test_allow_list_drops_forbidden():
    ctx, sent = build_context(RAW)
    blob = json.dumps(ctx)
    for forbidden in ("Alex", "1980", "Zurich", "x@y.z", "gps", "stream", "samples", "47.1"):
        assert forbidden not in blob, forbidden
    assert ctx["goal"] == "Be fit for hiking"
    assert ctx["power_summary"] == {"ftp_w": 250, "avg_power_w": 180}
    assert ctx["hr_summary"] == {"avg_hr": 140, "max_hr": 180}
    assert ctx["availability"][0] == {"day": "mon", "on": True, "max_minutes": 60}


def test_sent_list_is_readable_and_matches():
    ctx, sent = build_context(RAW)
    assert len(sent) == len(ctx)
    assert any(s.startswith("Your goal") for s in sent)
    assert not any("Alex" in s for s in sent)


def test_wrong_types_dropped():
    ctx, _ = build_context({"goal": 5, "weekly_sets": "x", "availability": "nope", "focus_notes": [None, 3]})
    assert "weekly_sets" not in ctx and "availability" not in ctx and "focus_notes" not in ctx

"""What stays when a session gets shorter: the coach rates the planned exercises for the user's goals
(services/importance.py); the phone shortens by it (js/utils/shorten.js)."""
import datetime as dt

import pytest

from tests.ai.conftest import call
from tests.test_planning import fresh, good, monday, prog, sessions, setup, use  # noqa: F401
from tests.test_program import user_of

SLUGS = ["barbell-squat", "bench-press", "plank", "romanian-dead-lift", "pull-ups", "side-plank", "kneeling-hip-flexor", "hamstring-stretch"]


def rating(key=("plank", "barbell-squat"), slugs=SLUGS):
    return {"exercises": [{"exercise": s, "importance": "key" if s in key else "normal"} for s in slugs]}


def shown(c):
    first = next(s for s in sessions(c, 1) if s["title"] == "Full body A")
    return {x["id"]: x.get("importance") for x in c.get(f"/api/sessions/{first['id']}").json()["exercises"]}


@pytest.mark.importance
def test_the_coach_rates_the_planned_exercises_once_and_again_for_new_goals(fresh, use, monday):
    from app.db import SessionLocal
    from app.models import AiCall
    from app.services import importance

    setup(fresh)
    fake = use([[call("propose_program", prog(good(monday)))],
                [call("rate_exercises", rating(slugs=SLUGS[:3]))],  # some missing: sent back
                [call("rate_exercises", rating(key=SLUGS), "c2")],  # nothing could give way: sent back
                [call("rate_exercises", rating(), "c3")],
                [call("rate_exercises", rating(key=("bench-press",)))]])
    fresh.post("/api/plan/generate", json={})
    assert fresh.get("/api/plan/job").json()["status"] == "done"
    assert len(fake.calls) == 4 and [t.name for t in fake.calls[1]["tools"]] == ["rate_exercises"]
    assert shown(fresh) == {"barbell-squat": "key", "bench-press": "normal", "plank": "key"}
    with SessionLocal() as db:
        user = user_of(db)
        assert "importance" in {c.purpose for c in db.query(AiCall).filter(AiCall.user_id == user.id)}
        assert importance.rate_planned(db, user) == 0 and len(fake.calls) == 4  # nothing new: no call
    assert fresh.post("/api/profile/focus-notes", json={"kind": "complaint", "text": "Neck hurts on the bike"}).status_code < 300
    with SessionLocal() as db:
        assert importance.rate_planned(db, user_of(db)) == len(SLUGS)  # a new complaint: all of them again
    assert shown(fresh)["bench-press"] == "key" and shown(fresh)["plank"] == "normal"


@pytest.mark.importance
def test_without_the_coach_nothing_is_asked_and_the_plain_rule_holds(fresh, use, monday):
    from app.db import SessionLocal
    from app.services import importance

    setup(fresh)
    fake = use([[call("propose_program", prog(good(monday)))], [call("rate_exercises", rating())]])
    fresh.post("/api/plan/generate", json={})
    assert shown(fresh)["plank"] == "key"
    assert fresh.put("/api/ai/settings", json={"mode": "manual"}).status_code == 200
    assert set(shown(fresh).values()) == {None}
    fresh.post("/api/profile/focus-notes", json={"kind": "focus", "text": "Legs"})
    with SessionLocal() as db:
        assert importance.rate_planned(db, user_of(db)) == 0 and len(fake.calls) == 2


@pytest.mark.importance
def test_a_failed_call_never_breaks_planning_and_waits(fresh, use, monday):
    from app.db import SessionLocal
    from app.services import importance

    setup(fresh)
    fake = use([[call("propose_program", prog(good(monday)))], *[[call("rate_exercises", rating(slugs=["nope"]), f"c{i}")] for i in range(5)]])
    fresh.post("/api/plan/generate", json={})
    assert fresh.get("/api/plan/job").json()["status"] == "done" and set(shown(fresh).values()) == {None}
    n = len(fake.calls)
    assert n > 1
    with SessionLocal() as db:
        assert importance.rate_planned(db, user_of(db)) == 0 and len(fake.calls) == n


@pytest.mark.importance
def test_a_lost_day_carries_over_the_key_exercises_first(fresh, use, monday, monkeypatch):
    """Four muscle groups lose their session and three exercises may join another one: the key one is among them."""
    from app.db import SessionLocal
    from app.models import Profile
    from app.services import short_week

    lost = ["bench-press", "seated-cable-rows", "side-lateral-raise", "plank"]
    setup(fresh)
    with SessionLocal() as db:
        user = user_of(db)

        def row(day, title, ids):
            return {"id": None, "date": day, "kind": "strength", "sport": "", "title": title, "minutes": 40, "summary": "",
                    "content": {"exercises": [{"id": i, "sets": 3, "reps": 8} for i in ids]}}

        def carried():
            days = [monday + dt.timedelta(days=7)]
            out = short_week.place(db, user, [row(days[0], "Legs", ["barbell-squat"])], [row(days[0], "Upper", lost)], days, set(), {}, 7, False)
            return [x["id"] for x in out[0]["content"]["exercises"]][1:]

        assert carried() == lost[:3]
        db.query(Profile).filter(Profile.user_id == user.id).one().importance = {"basis": "", "levels": {"plank": "key"}}
        db.flush()
        assert carried()[0] == "plank"
        db.rollback()

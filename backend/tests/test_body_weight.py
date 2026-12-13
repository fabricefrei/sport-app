"""Optional body weight: entries, the load of pull-ups and dips, and what the coach sees."""
import datetime as dt

from sqlalchemy import select

from tests.test_ai_features import use  # noqa: F401  (fixture)
from tests.test_read_endpoints import demo  # noqa: F401  (fixture)
from tests.test_write_endpoints import login_other


def add_pullup_session(slug="gym-bw"):
    from app.db import SessionLocal
    from app.models import PlannedSession, User
    from app.services import clock
    from app.services.library import load_library
    with SessionLocal() as db:
        load_library(db)
        user = db.scalar(select(User).where(User.username == "alex"))
        db.add(PlannedSession(user_id=user.id, slug=slug, date=clock.today(), kind="strength", title="Pull day",
                              minutes=40, content={"exercises": [
                                  {"id": "pull-ups", "sets": 2, "reps": 8, "weight": None, "bodyweight": True, "why": "back"},
                                  {"id": "squat", "sets": 1, "reps": 5, "weight": 100, "why": "legs"}]}))
        db.commit()


def log_and_finish(c, slug="gym-bw"):
    c.post(f"/api/sessions/{slug}/sets", json={"exercise": "pull-ups", "set": 1, "weight": 0, "reps": 8})
    c.post(f"/api/sessions/{slug}/sets", json={"exercise": "pull-ups", "set": 2, "weight": 10, "reps": 5})
    c.post(f"/api/sessions/{slug}/sets", json={"exercise": "squat", "set": 1, "weight": 100, "reps": 5})
    r = c.post(f"/api/sessions/{slug}/finish", json={"durationSeconds": 2400})
    assert r.status_code == 200, r.text
    return r.json()


def e1rm(metric):
    from app.db import SessionLocal
    from app.models import Metric
    with SessionLocal() as db:
        return [m.value for m in db.scalars(select(Metric).where(Metric.metric == metric))]


def volume(slug="gym-bw"):
    from app.db import SessionLocal
    from app.models import PlannedSession, SessionResult
    with SessionLocal() as db:
        s = db.scalar(select(PlannedSession).where(PlannedSession.slug == slug))
        return db.scalar(select(SessionResult).where(SessionResult.session_id == s.id)).volume


def test_starts_empty_and_entries_are_one_per_day(demo):
    assert demo.get("/api/body-weight").json() == {"latest": None, "entries": []}
    r = demo.post("/api/body-weight", json={"kg": 78.4}).json()
    assert r["latest"]["kg"] == 78.4 and r["latest"]["change"] == "" and len(r["entries"]) == 1
    r = demo.post("/api/body-weight", json={"kg": 78.0}).json()  # same day again corrects it
    assert len(r["entries"]) == 1 and r["entries"][0]["kg"] == 78.0 and r["entries"][0]["source"] == "manual"
    earlier = (dt.date.fromisoformat(r["entries"][0]["date"]) - dt.timedelta(days=30)).isoformat()
    r = demo.post("/api/body-weight", json={"kg": 80.0, "date": earlier}).json()
    assert [e["kg"] for e in r["entries"]] == [78.0, 80.0]  # newest first
    assert r["latest"]["kg"] == 78.0 and r["latest"]["change"].endswith(f"2 kg since {r['entries'][1]['label']}")


def test_edit_and_delete(demo):
    today = demo.post("/api/body-weight", json={"kg": 78.0}).json()["entries"][0]
    day = dt.date.fromisoformat(today["date"])
    old = demo.post("/api/body-weight", json={"kg": 81.0, "date": (day - dt.timedelta(days=7)).isoformat()}).json()
    old_id = old["entries"][1]["id"]
    r = demo.put(f"/api/body-weight/{old_id}", json={"kg": 80.5, "date": (day - dt.timedelta(days=6)).isoformat()}).json()
    assert r["entries"][1]["kg"] == 80.5 and r["entries"][1]["date"] == (day - dt.timedelta(days=6)).isoformat()
    # moving an entry onto a day that has one replaces that day's entry
    r = demo.put(f"/api/body-weight/{old_id}", json={"kg": 79.0, "date": today["date"]}).json()
    assert len(r["entries"]) == 1 and r["entries"][0]["kg"] == 79.0
    assert demo.delete(f"/api/body-weight/{old_id}").json() == {"latest": None, "entries": []}
    assert demo.delete(f"/api/body-weight/{old_id}").status_code == 404


def test_rejects_silly_values_and_future_days(demo):
    assert demo.post("/api/body-weight", json={"kg": 7}).status_code == 409
    assert demo.post("/api/body-weight", json={"kg": 0}).status_code == 422
    future = (dt.date.today() + dt.timedelta(days=5)).isoformat()
    r = demo.post("/api/body-weight", json={"kg": 78, "date": future})
    assert r.status_code == 409 and "future" in r.json()["detail"]


def test_entries_are_per_user(demo):
    entry = demo.post("/api/body-weight", json={"kg": 78.0}).json()["entries"][0]
    login_other(demo)
    assert demo.get("/api/body-weight").json()["entries"] == []
    assert demo.delete(f"/api/body-weight/{entry['id']}").status_code == 404
    assert demo.put(f"/api/body-weight/{entry['id']}", json={"kg": 60}).status_code == 404


def test_without_body_weight_pullups_count_only_the_added_weight(demo):
    add_pullup_session()
    result = log_and_finish(demo)
    assert volume() == 10 * 5 + 100 * 5
    assert e1rm("e1rm:pull-ups") == []  # the added weight alone says nothing about the lift
    titles = [h["title"] for h in result["highlights"]]
    assert any(t.startswith("Pull ups body weight × 8, +10 × 5") for t in titles), titles


def test_with_body_weight_pullups_count_body_weight_plus_added(demo):
    demo.post("/api/body-weight", json={"kg": 80})
    add_pullup_session()
    log_and_finish(demo)
    assert volume() == 80 * 8 + 90 * 5 + 100 * 5
    assert e1rm("e1rm:pull-ups") == [round(90 * (1 + 5 / 30), 1)]  # best set: 90 kg × 5
    assert e1rm("e1rm:squat")  # loaded lifts are unchanged


def test_coach_sees_only_the_latest_body_weight(demo):
    from app.ai.context import build_context
    from app.db import SessionLocal
    from app.models import User
    from app.services import coach
    demo.post("/api/body-weight", json={"kg": 80, "date": (dt.date.today() - dt.timedelta(days=20)).isoformat()})
    demo.post("/api/body-weight", json={"kg": 78.5})
    with SessionLocal() as db:
        ctx, _ = build_context(coach.raw_context(db, db.scalar(select(User).where(User.username == "alex"))))
    assert ctx["body_weight"]["kg"] == 78.5 and set(ctx["body_weight"]) == {"kg", "date"}
    seen = demo.get("/api/coach/view").json()
    assert any("Body weight" in item for g in seen["sent"] for item in g["items"])


def test_coach_context_has_no_body_weight_without_entries(demo):
    from app.ai.context import build_context
    from app.db import SessionLocal
    from app.models import User
    from app.services import coach
    with SessionLocal() as db:
        ctx, _ = build_context(coach.raw_context(db, db.scalar(select(User).where(User.username == "alex"))))
    assert "body_weight" not in ctx


def test_last_logged_sets_mark_added_weight():
    from app.services.planning import last_text
    assert last_text([(10, 6), (10, 5)], added=True) == "+10 kg × 6, 5"
    assert last_text([(0, 8), (5, 6)], added=True) == "+0 × 8, +5 × 6"
    assert last_text([(80, 6)]) == "80 kg × 6"


def test_next_weights_request_says_pullup_weight_is_added_on_top(demo, use):
    fake = use(["Good session."])
    demo.post("/api/body-weight", json={"kg": 80})
    add_pullup_session()
    log_and_finish(demo)
    sent = str(fake.calls[0])
    assert "body_weight_share" in sent
    assert '\\"kg\\": 80' in sent or '"kg": 80' in sent  # the latest body weight is in the context

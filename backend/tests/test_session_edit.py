"""Changing a planned session before it starts: the preview screen's edits."""
from tests.test_read_endpoints import demo  # noqa: F401  (fixture)
from tests.test_write_endpoints import login_other


def items(session):
    return [{"id": x["id"], "sets": x.get("sets", 2), "reps": x.get("reps"), "seconds": x.get("seconds"),
             "weight": x.get("weight")} for x in session["exercises"]]


def load_library():
    from app.db import SessionLocal
    from app.services.library import load_library as load

    with SessionLocal() as db:
        load(db)


def test_edit_gym_session_changes_sets_weights_order_and_adds_from_library(demo):
    load_library()
    before = demo.get("/api/sessions/gym-full").json()
    body = items(before)
    squat = next(x for x in body if x["id"] == "squat")
    squat.update(sets=5, reps=5, weight=85)
    removed = body.pop()["id"]
    body.reverse()
    body.append({"id": "trap-bar-deadlift", "sets": 3, "reps": 5, "weight": None})
    r = demo.put("/api/sessions/gym-full/plan", json={"exercises": body})
    assert r.status_code == 200, r.text
    after = r.json()
    assert [x["id"] for x in after["exercises"]] == [x["id"] for x in body]
    assert removed not in [x["id"] for x in after["exercises"]]
    sq = next(x for x in after["exercises"] if x["id"] == "squat")
    assert (sq["sets"], sq["reps"], sq["weight"]) == (5, 5, 85)
    assert sq["why"] == next(x for x in before["exercises"] if x["id"] == "squat")["why"]  # the coach's note stays
    added = after["exercises"][-1]
    assert added["name"] and added["why"] == "Added by you." and added["sets"] == 3
    assert demo.get("/api/sessions/gym-full").json() == after
    assert demo.get("/api/plan/week").json()["stale"] is False  # the user's own change does not make the week stale


def test_user_weights_skip_the_ai_safety_cap_and_clearing_means_find_it(demo):
    body = items(demo.get("/api/sessions/gym-full").json())
    body[0]["weight"] = 200  # far over +10 %: the user may do that, the AI may not
    assert demo.put("/api/sessions/gym-full/plan", json={"exercises": body}).json()["exercises"][0]["weight"] == 200
    body[0]["weight"] = None
    assert demo.put("/api/sessions/gym-full/plan", json={"exercises": body}).json()["exercises"][0]["weight"] is None


def test_edit_refuses_unknown_duplicate_and_started_sessions(demo):
    body = items(demo.get("/api/sessions/gym-full").json())
    assert demo.put("/api/sessions/gym-full/plan", json={"exercises": body + [{"id": "no-such", "sets": 3, "reps": 8}]}).status_code == 409
    assert demo.put("/api/sessions/gym-full/plan", json={"exercises": body + body[:1]}).status_code == 409
    assert demo.put("/api/sessions/gym-full/plan", json={"exercises": []}).status_code == 422
    assert demo.put("/api/sessions/gym-full/plan", json={"exercises": [{**body[0], "sets": 0}]}).status_code == 422
    demo.post("/api/sessions/gym-full/sets", json={"exercise": body[0]["id"], "set": 1, "weight": 80, "reps": 6})
    r = demo.put("/api/sessions/gym-full/plan", json={"exercises": body})
    assert r.status_code == 409 and "started" in r.json()["detail"]


def test_stretching_session_can_drop_a_stretch_but_not_take_a_gym_exercise(demo):
    before = demo.get("/api/sessions/stretch-sun").json()
    body = items(before)[:-1]
    r = demo.put("/api/sessions/stretch-sun/plan", json={"exercises": body})
    assert r.status_code == 200 and len(r.json()["exercises"]) == len(before["exercises"]) - 1
    assert r.json()["exercises"][0]["hold"] == before["exercises"][0]["hold"]
    assert demo.put("/api/sessions/stretch-sun/plan", json={"exercises": body + [{"id": "squat", "sets": 3, "reps": 5}]}).status_code == 409


def test_edit_workout_steps_sets_the_time(demo):
    w = demo.get("/api/workouts/ride-long").json()
    steps = [{k: st[k] for k in ("kind", "label", "minutes", "zone", "target")} for st in w["steps"]]
    steps[0]["minutes"] += 5
    r = demo.put("/api/workouts/ride-long/plan", json={"steps": steps})
    assert r.status_code == 200, r.text
    assert r.json()["steps"][0]["minutes"] == w["steps"][0]["minutes"] + 5
    assert r.json()["minutes"] == sum(st["minutes"] for st in steps)
    week = demo.get("/api/plan/week").json()
    item = next(s for d in week["days"] for s in d["sessions"] if s["id"] == "ride-long")
    assert item["minutes"] == sum(st["minutes"] for st in steps)
    assert demo.put("/api/workouts/ride-long/plan", json={"steps": [{**steps[0], "zone": 6}]}).status_code == 422


def test_edits_are_per_user(demo):
    body = items(demo.get("/api/sessions/gym-full").json())
    login_other(demo)
    assert demo.put("/api/sessions/gym-full/plan", json={"exercises": body}).status_code == 404

"""Exercises a user adds for themselves: only that user sees and plans them; a used one is hidden instead of
deleted; the first account sees what is used but not in the shared library (own exercises and swaps by name)."""
from tests.test_read_endpoints import demo  # noqa: F401  (fixture)
from tests.test_write_endpoints import login_other

BAND_ROW = {"name": "Band face pull at the door", "category": "strength", "logging": "reps", "sides": "both",
            "pattern": "pull_horizontal", "equipment": "Resistance band", "primary": ["shoulders"],
            "secondary": ["traps"], "how": ["Band at face height.", "Pull to the forehead, elbows high."]}


def test_create_edit_find_and_only_the_owner_sees_it(demo):
    r = demo.post("/api/exercises", json=BAND_ROW)
    assert r.status_code == 201, r.text
    own = r.json()
    assert own["own"] is True and own["logging"] == "reps" and own["defaults"]["sets"] == 3
    slug = next(x["id"] for x in demo.get("/api/exercises", params={"q": "band face", "limit": 600}).json() if x["own"])
    assert slug.startswith("own-")
    assert demo.get(f"/api/exercises/{slug}/media").json()["primary"] == ["shoulders"]

    r = demo.put(f"/api/exercises/{slug}", json={**BAND_ROW, "name": "Band pull to face", "category": "hold",
                                                 "logging": "weight_reps"})
    assert r.status_code == 200 and r.json()["name"] == "Band pull to face"
    assert r.json()["logging"] == "seconds" and r.json()["category"] == "hold"  # a hold is timed

    assert demo.post("/api/exercises", json={**BAND_ROW, "primary": ["wings"]}).status_code == 422

    login_other(demo)
    assert demo.get(f"/api/exercises/{slug}").status_code == 404
    assert not [x for x in demo.get("/api/exercises", params={"q": "band", "limit": 600}).json() if x["own"]]
    assert demo.put(f"/api/exercises/{slug}", json=BAND_ROW).status_code == 404
    assert demo.delete(f"/api/exercises/{slug}").status_code == 404


def test_own_exercise_in_a_session_and_the_admin_list(demo):
    slug = demo.post("/api/exercises", json=BAND_ROW).json()
    slug = next(x["id"] for x in demo.get("/api/exercises", params={"q": "band face", "limit": 600}).json() if x["own"])
    session = demo.get("/api/sessions/gym-full").json()
    body = [{"id": x["id"], "sets": x["sets"], "reps": x.get("reps"), "weight": x.get("weight")} for x in session["exercises"]]
    r = demo.put("/api/sessions/gym-full/plan", json={"exercises": [*body, {"id": slug, "sets": 3, "reps": 12}]})
    assert r.status_code == 200, r.text
    demo.post("/api/sessions/gym-full/swap", json={"exercise": "squat", "name": "Sandbag squat", "missing": False})
    demo.post("/api/sessions/gym-full/sets", json={"exercise": "squat", "set": 1, "weight": 30, "reps": 10})

    rows = demo.get("/api/exercises/unlisted").json()
    assert {(r["kind"], r["name"]) for r in rows} >= {("own", "Band face pull at the door"), ("swap", "Sandbag squat")}

    # in a plan: deleting hides it (old plans and logs keep working), it is no longer offered
    assert demo.delete(f"/api/exercises/{slug}").status_code == 204
    assert not [x for x in demo.get("/api/exercises", params={"q": "band face", "limit": 600}).json() if x["own"]]
    assert demo.get("/api/sessions/gym-full").json()["exercises"][-1]["name"] == "Band face pull at the door"

    login_other(demo)
    assert demo.get("/api/exercises/unlisted").status_code == 409  # only the first account
    # another user cannot plan it
    other = demo.post("/api/exercises", json={**BAND_ROW, "name": "Unused one"})
    mine = next(x["id"] for x in demo.get("/api/exercises", params={"q": "unused", "limit": 600}).json() if x["own"])
    assert demo.delete(f"/api/exercises/{mine}").status_code == 204  # never used: really gone
    assert demo.get(f"/api/exercises/{mine}").status_code == 404
    assert other.status_code == 201


def test_swaps_offer_own_exercises_to_their_owner_only(demo):
    from app.db import SessionLocal
    from app.models import Exercise
    from app.services.library import load_library, swap_options

    with SessionLocal() as db:
        load_library(db)
    body = {"name": "Belt squat", "category": "strength", "logging": "weight_reps", "sides": "both", "pattern": "squat",
            "equipment": "Belt squat machine", "primary": ["quadriceps"], "secondary": [], "how": []}
    own = demo.post("/api/exercises", json=body).json()["id"]
    rows = demo.get("/api/sessions/gym-full/swaps/barbell-squat").json()
    ids = [r["id"] for r in rows]
    assert own in ids and "hack-squat-machine" in ids and not {"squat", "rdl", "barbell-squat"} & set(ids)
    with SessionLocal() as db:  # without a user, and so for the names in a plan, nobody's own exercises
        assert own not in [e.slug for e in swap_options(db, db.get(Exercise, "barbell-squat"), set(), limit=100)]
    login_other(demo)
    assert demo.get("/api/sessions/gym-full/swaps/barbell-squat").status_code == 404

"""Getting started without a form: the coach reads the question template (get_intake), asks only what is missing,
and saves everything in one profile card. Applying it asks the coach for the weekly approach (fake provider)."""
import json

from app.ai.intake import ITEMS
from app.ai.tools import EQUIPMENT
from tests.ai.conftest import call
from tests.test_planning import fresh, monday, setup, use  # noqa: F401

ROOT = __import__("pathlib").Path(__file__).resolve().parents[2]


def tool_answers(fake):
    """Every tool answer the coach got back, as text."""
    return json.dumps([str(m) for c in fake.calls for m in c["messages"]])


def test_the_template_is_general_and_says_what_is_missing(fresh, use):
    fake = use([[call("get_intake", {})], "What do you want from your training?"])
    r = fresh.post("/api/coach/messages", json={"text": "Ask me the questions you need."})
    assert r.status_code == 200, r.text
    answer = tool_answers(fake)
    assert "still_needed" in answer and "experience" in answer and "upcoming" in answer
    assert "Dirk" not in json.dumps(ITEMS)  # general, not one user's template
    assert {i["id"] for i in ITEMS if i["needed"]} == {"goal", "days", "experience"}


def test_what_the_user_said_counts_as_known(fresh, use):
    setup(fresh)
    use([[call("update_profile", {"about": {"experience": "Two years of gym", "health": "none"}})], "Please check."])
    fresh.post("/api/coach/messages", json={"text": "Two years of gym, nothing hurts."})
    fresh.post("/api/coach/proposal/confirm")
    fake = use([[call("get_intake", {})], "Anything coming up?"])
    fresh.post("/api/coach/messages", json={"text": "What else do you need?"})
    answer = tool_answers(fake)
    assert '\\"still_needed\\": []' in answer
    assert "Two years of gym" in answer and '\\"health\\"' not in answer.split("still_open")[1].split("]")[0]


def test_one_card_saves_everything_and_then_the_approach_is_asked_for(fresh, use):
    days = [{"day": d, "on": d in ("mon", "wed", "sat")} for d in ("mon", "tue", "wed", "thu", "fri", "sat", "sun")]
    args = {"goal": "Fitter for hiking, a bit stronger.", "availability": days,
            "about": {"experience": "New to strength training", "start": "Next Monday, gently"},
            "gym": {"name": "Home", "only_equipment": ["Dumbbells", "Resistance band"]},
            "own_activities": [{"title": "Volleyball", "schedule": "weekly", "weekday": "thu", "minutes": 90,
                                "intensity": "hard", "loads": ["legs", "shoulders"]}],
            "focus_notes": [{"kind": "complaint", "text": "Knee hurts on stairs"}], "ftp_w": 180}
    use([[call("update_profile", args)], "This is what I understood. Apply it?"])
    reply = fresh.post("/api/coach/messages", json={"text": "I want to get fitter for hiking..."}).json()
    labels = [i["label"] for i in reply["proposal"]["items"]]
    assert labels == ["Goal", "Days", "Complaint", "Experience", "Start", "Where", "Fixed activity", "FTP"]
    assert "Home: Dumbbells, Resistance band" in str(reply)
    assert fresh.get("/api/profile").json()["setupDone"] is False  # nothing saved before Apply

    r = fresh.post("/api/coach/proposal/confirm").json()
    assert r["ok"] and r["suggestApproach"] is True
    p = fresh.get("/api/profile").json()
    assert p["setupDone"] and p["ownActivities"][0]["title"] == "Volleyball"
    gyms = fresh.get("/api/gyms").json()
    assert gyms[0]["name"] == "Home" and gyms[0]["active"] and "Barbell" in gyms[0]["missing"]
    assert "Dumbbells" not in gyms[0]["missing"]
    seen = json.dumps(fresh.get("/api/coach/view").json())
    assert "New to strength training" in seen  # What the coach sees shows the notes


def test_no_approach_question_once_one_is_agreed_or_setup_is_incomplete(fresh, use):
    use([[call("update_profile", {"about": {"sports": "Running"}})], "Apply?"])
    fresh.post("/api/coach/messages", json={"text": "I like running"})
    r = fresh.post("/api/coach/proposal/confirm").json()
    assert r["ok"] and "suggestApproach" not in r  # no goal and no days yet


def test_the_equipment_list_covers_the_library():
    lib = json.loads((ROOT / "data/seed/exercises.json").read_text())
    lib = lib if isinstance(lib, list) else lib["exercises"]
    assert {e["equipment"] for e in lib if e.get("equipment") and not e["hidden"]} <= set(EQUIPMENT)


def test_equipment_that_is_there_after_all_and_only_the_gym_trained_at_counts(fresh, use):
    """A gym described again is as described the last time, and the coach hears what is missing where the user trains."""
    setup(fresh)
    for kit in (["Dumbbells"], ["Dumbbells", "Bench"]):
        use([[call("update_profile", {"gym": {"name": "Home", "only_equipment": kit}})], "Please check."])
        fresh.post("/api/coach/messages", json={"text": "What I have at home"})
        assert fresh.post("/api/coach/proposal/confirm").json()["ok"]
        gyms = fresh.get("/api/gyms").json()
        assert [g["name"] for g in gyms] == ["Home"] and set(gyms[0]["missing"]) == set(EQUIPMENT) - set(kit)
    city = next(g for g in fresh.post("/api/gyms", json={"name": "City"}).json() if g["name"] == "City")
    fresh.put(f"/api/gyms/{city['id']}", json={"missing": ["Sled"]})
    fresh.put(f"/api/gyms/{city['id']}/active")
    fake = use(["Fine."])
    fresh.post("/api/coach/messages", json={"text": "Hello"})
    context = json.loads(fake.calls[0]["system"].context.split("\n", 1)[1])
    assert context["equipment_missing"] == ["Sled"]

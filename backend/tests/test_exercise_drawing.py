"""The coach writes the pose of a program's exercise that has no drawing (services/exercise_drawing.py)."""
import pytest
from sqlalchemy import null, select

from tests.test_planning import fresh, monday, use  # noqa: F401

POSE = {"view": "side", "fixed": "hands", "equipment": [{"type": "mat", "from": -60, "to": 200}],
        "start": {"rest": {"part": "feet", "height": 0, "settle": "hands"}, "pelvis": {"pitch": 80},
                  "shoulders": {"flex": 90}, "ankles": {"flex": 10}},
        "end": {"rest": {"part": "feet", "height": 0, "settle": "hands"}, "pelvis": {"pitch": 80},
                "shoulders": {"flex": 60}, "elbows": {"flex": 80}, "ankles": {"flex": 10}}}
BETTER = {**POSE, "end": {**POSE["end"], "elbows": {"flex": 95}}}


def _forget_coach_poses():
    from app.db import SessionLocal
    from app.models import Exercise

    with SessionLocal() as db:
        for e in db.scalars(select(Exercise).where(Exercise.rig.is_not(None))):
            if (e.rig or {}).get("by") == "coach":
                e.rig = null()  # SQL NULL, not a JSON null: "has no pose" is asked in SQL
        db.commit()


@pytest.fixture
def clean():
    from app.services import exercise_drawing

    _forget_coach_poses()
    exercise_drawing._gave_up.clear()
    yield
    _forget_coach_poses()
    exercise_drawing._gave_up.clear()


def _undrawn(db, slugs):
    from app.models import Exercise

    return [s for s in slugs if (e := db.get(Exercise, s)).rig is None and not e.everkinetic_id]


@pytest.mark.exercise_drawing
def test_after_a_program_the_coach_draws_what_has_no_drawing(fresh, use, monday, clean):
    from app.db import SessionLocal
    from app.models import AiCall, Exercise
    from app.services import exercise_drawing
    from tests.ai.conftest import call
    from tests.test_planning import good, prog, setup
    from tests.test_program import user_of

    program = prog(good(monday))
    slugs = list(dict.fromkeys(x["exercise"] for w in program["workouts"] for x in w.get("exercises") or []))
    with SessionLocal() as db:
        todo = sorted(_undrawn(db, slugs))
    assert todo and "barbell-squat" not in todo  # it has an Everkinetic drawing and a hand-made pose
    setup(fresh)
    steps = [[call("propose_program", program)],
             [call("write_exercise_pose", {"exercise": "nope", "rig": POSE})],  # wrong id: refused, asked again
             [call("write_exercise_pose", {"exercise": todo[0], "rig": POSE}, "c2")]]
    steps += [[call("write_exercise_pose", {"exercise": todo[0], "rig": POSE})]]  # the look: same pose again
    for s in todo[1:exercise_drawing.BATCH]:
        steps += [[call("write_exercise_pose", {"exercise": s, "rig": POSE})]] * 2
    fake = use(steps)
    fake.sees_images = True
    fresh.post("/api/plan/generate", json={})
    assert fresh.get("/api/plan/job").json()["status"] == "done"
    assert not fake.steps and [t.name for t in fake.calls[1]["tools"]] == ["write_exercise_pose"]
    request = fake.calls[1]["messages"][0]
    assert f'"{todo[0]}"' in request.text and "Health first" not in request.text and not request.images  # no profile
    media = fresh.get(f"/api/exercises/{todo[0]}/media").json()
    assert media["rig"] == {**POSE, "by": "coach"}  # checked, looked at by the coach, marked as its own
    with SessionLocal() as db:
        user = user_of(db)
        assert "exercise_pose" in {c.purpose for c in db.query(AiCall).filter(AiCall.user_id == user.id)}
        left = _undrawn(db, slugs)
        assert len(left) == max(0, len(todo) - exercise_drawing.BATCH)
        if not left:
            assert exercise_drawing.draw_program(db, user) == 0  # once per exercise
        assert db.get(Exercise, "barbell-squat").rig.get("by") is None


def test_the_coach_looks_at_its_sketch_and_corrects_once(fresh, use, clean):
    from app.db import SessionLocal
    from app.models import Exercise
    from app.services import exercise_drawing
    from tests.ai.conftest import call
    from tests.test_program import user_of

    fake = use([[call("write_exercise_pose", {"exercise": "ab-roller", "rig": POSE})],
                [call("write_exercise_pose", {"exercise": "ab-roller", "rig": BETTER})],
                [call("write_exercise_pose", {"exercise": "plank", "rig": POSE})],
                "I cannot tell."])  # no answer at the second look: nothing is saved for this one
    fake.sees_images = True
    with SessionLocal() as db:
        user = user_of(db)
        assert db.get(Exercise, "plank").rig is None and db.get(Exercise, "ab-roller").rig is None
        assert exercise_drawing.draw(db, user, ["plank", "ab-roller"]) == 1
        look = fake.calls[1]["messages"][0]
        assert len(look.images) == 1 and look.images[0][:4] == b"\x89PNG" and "Second look" in look.text
        assert db.get(Exercise, "ab-roller").rig == {**BETTER, "by": "coach"}
        assert db.get(Exercise, "plank").rig is None
        assert exercise_drawing.draw(db, user, ["plank"]) == 0 and len(fake.calls) == 4  # waits before asking again


def test_a_model_that_reads_no_pictures_draws_nothing(fresh, use, clean):
    from app.db import SessionLocal
    from app.services import exercise_drawing
    from tests.test_program import user_of

    fake = use([])
    with SessionLocal() as db:
        assert exercise_drawing.draw(db, user_of(db), ["plank"]) == 0 and not fake.calls


def test_the_setting_decides_what_is_drawn(fresh, clean):
    from app.db import SessionLocal
    from app.services import clock, exercise_drawing
    from tests.test_program import user_of

    slugs = ["plank", "bench-press", "barbell-squat"]  # no drawing, Everkinetic only, hand pose
    with SessionLocal() as db:
        user = user_of(db)

        def names():
            return [e.slug for e in exercise_drawing.missing(db, user, slugs, clock.now())]

        assert user.coach_drawings == "missing" and names() == ["plank"]
        user.coach_drawings = "all"
        assert names() == ["bench-press", "plank"]
        user.coach_drawings, user.body_map = "missing", "female"
        assert names() == ["bench-press", "plank"]
        user.coach_drawings = "off"
        assert names() == []
        db.rollback()
    assert fresh.put("/api/accounts/me", json={"coachDrawings": "off"}).json()["user"]["coachDrawings"] == "off"
    assert fresh.get("/api/auth/me").json()["user"]["coachDrawings"] == "off"
    assert fresh.put("/api/accounts/me", json={"coachDrawings": "some"}).status_code == 422


def test_anthropic_gets_the_picture_before_the_text():
    from app.ai.providers.anthropic import to_api_messages
    from app.ai.providers.base import Message

    content = to_api_messages([Message("user", text="look", images=[b"\x89PNG..."])])[0]["content"]
    assert [b["type"] for b in content] == ["image", "text"]
    assert content[0]["source"]["type"] == "base64" and content[0]["source"]["media_type"] == "image/png"

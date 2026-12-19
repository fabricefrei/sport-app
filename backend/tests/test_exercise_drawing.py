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
def test_after_a_program_the_job_no_longer_draws_but_the_module_still_can(fresh, monkeypatch, monday, clean):
    import re

    from app.db import SessionLocal
    from app.models import AiCall, Exercise
    from app.services import coach_ai, exercise_drawing
    from tests.ai.conftest import FakeProvider, call
    from tests.test_planning import good, prog, setup
    from tests.test_program import user_of

    program = prog(good(monday))

    class Drawer(FakeProvider):  # writes the program, then a pose for whatever exercise the request names
        sees_images = True

        def complete(self, system, messages, tools, max_tokens=16000):
            if not self.calls:
                self.steps = [[call("propose_program", program)]]
            else:
                slug = re.search(r'"id": "([^"]+)"', messages[0].text).group(1)
                self.steps = [[call("write_exercise_pose", {"exercise": slug, "rig": POSE})]]
            return super().complete(system, messages, tools, max_tokens)

    fake = Drawer([])
    monkeypatch.setattr(coach_ai, "make_provider", lambda db, user, timeout: fake)
    slugs = list(dict.fromkeys(x["exercise"] for w in program["workouts"] for x in w.get("exercises") or []))
    with SessionLocal() as db:
        todo = _undrawn(db, slugs)
    assert todo and "barbell-squat" not in todo  # it has an Everkinetic drawing and a hand-made pose
    setup(fresh)
    fresh.post("/api/plan/generate", json={})
    assert fresh.get("/api/plan/job").json()["status"] == "done"
    assert len(fake.calls) == 1  # switched off since 2026-12-19 (videos instead): the job draws nothing
    with SessionLocal() as db:
        user = user_of(db)
        exercise_drawing.draw_program(db, user)  # the module itself still works when called
    assert [t.name for t in fake.calls[1]["tools"]] == ["write_exercise_pose"]
    first, look = fake.calls[1]["messages"][0], fake.calls[2]["messages"][0]
    assert "Health first" not in first.text and not first.images and len(look.images) == 1  # no profile; then the sketch
    with SessionLocal() as db:
        user = user_of(db)
        order = exercise_drawing.wanted(db, user)
        assert set(slugs) <= set(order)
        drawn = [s for s in order if s in todo][:exercise_drawing.BATCH]  # what the next sessions use comes first
        assert f'"{drawn[0]}"' in first.text and len(fake.calls) == 1 + 2 * len(drawn)
        for s in drawn:
            assert db.get(Exercise, s).rig == {**POSE, "by": "coach"}  # checked, looked at by the coach, marked
        assert "exercise_pose" in {c.purpose for c in db.query(AiCall).filter(AiCall.user_id == user.id)}
        assert len(_undrawn(db, slugs)) == len(todo) - len(drawn)
        assert exercise_drawing.draw_program(db, user) == len(todo) - len(drawn)  # the next pass takes the rest
        assert exercise_drawing.draw_program(db, user) == 0  # once per exercise
        assert db.get(Exercise, "barbell-squat").rig.get("by") is None


@pytest.mark.exercise_drawing
def test_an_exercise_only_a_session_uses_is_drawn_too(fresh, use, monday, clean):
    """A week plan, a check-in or a swap can bring in an exercise the program does not name."""
    import datetime as dt

    from app.db import SessionLocal
    from app.models import Exercise, PlannedSession
    from app.services import clock, exercise_drawing
    from tests.ai.conftest import call
    from tests.test_program import user_of

    held = {**POSE, "end": POSE["start"]}  # a hold: one picture, given twice
    fake = use([[call("write_exercise_pose", {"exercise": "plank", "rig": held})]] * 2)
    fake.sees_images = True
    with SessionLocal() as db:
        user = user_of(db)
        db.add(PlannedSession(user_id=user.id, slug="stretch-1", date=clock.today() + dt.timedelta(days=1),
                              kind="mobility", title="Stretch", minutes=15,
                              content={"exercises": [{"id": "plank", "sets": 2, "hold": "2 × 30 s"}]}))
        db.commit()
        assert exercise_drawing.wanted(db, user) == ["plank"]
        assert exercise_drawing.draw_program(db, user) == 1 and not fake.steps
        assert db.get(Exercise, "plank").rig == {**held, "by": "coach"}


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
        assert exercise_drawing.draw(db, user, ["ab-roller", "plank"]) == 1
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
        assert names() == ["plank", "bench-press"]
        user.coach_drawings, user.body_map = "missing", "female"
        assert names() == ["plank", "bench-press"]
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

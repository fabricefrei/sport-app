"""Pose data for the coach's exercise drawings: every shipped pose is valid, bad ones are refused."""
import copy
import json

import pytest

from app.schemas.rig import check_rig
from app.services.library import LIBRARY_FILE, RIGS_FILE

RIGS = json.loads(RIGS_FILE.read_text(encoding="utf-8"))


def test_every_shipped_pose_is_valid_and_belongs_to_a_library_exercise():
    slugs = {e["slug"] for e in json.loads(LIBRARY_FILE.read_text(encoding="utf-8"))}
    assert RIGS
    for slug, rig in RIGS.items():
        assert slug in slugs, slug
        assert check_rig(rig) == rig, slug  # stored exactly as written: nothing dropped, nothing added


@pytest.mark.parametrize("change", [
    lambda r: r["start"].update(knees={"flex": -20}),          # a knee does not bend forward
    lambda r: r["end"].update(elbows={"flex": 200}),
    lambda r: r["start"].update(wings={"flap": 10}),           # unknown joint
    lambda r: r.update(view="top"),
    lambda r: r["end"].update(rest={"on": "floor", "part": "hips"}),
    lambda r: r.update(equipment=[{"type": "bench", "across": True}]),  # no height, no place
    lambda r: r.update(equipment=[{"type": "trampoline"}]),
    lambda r: r.pop("end"),
    lambda r: r.update(end=copy.deepcopy(r["start"])),          # two equal pictures show no movement
])
def test_bad_poses_are_refused(change):
    rig = copy.deepcopy(RIGS["bodyweight-squat"])
    change(rig)
    with pytest.raises(ValueError):
        check_rig(rig)


def test_library_load_stores_the_poses_and_skips_a_bad_one(client, tmp_path):
    from sqlalchemy import select

    from app.db import SessionLocal
    from app.models import Exercise
    from app.services import exercises
    from app.services.library import load_library

    library = [e for e in json.loads(LIBRARY_FILE.read_text(encoding="utf-8"))
               if e["slug"] in ("bodyweight-squat", "dead-bug", "barbell-squat")]
    bad = copy.deepcopy(RIGS["dead-bug"])
    bad["start"]["knees"] = {"flex": 500}
    (tmp_path / "exercises.json").write_text(json.dumps(library), encoding="utf-8")
    (tmp_path / "exercise_rigs.json").write_text(json.dumps(
        {"bodyweight-squat": RIGS["bodyweight-squat"], "barbell-squat": RIGS["barbell-squat"], "dead-bug": bad,
         "no-such-exercise": RIGS["dead-bug"]}), encoding="utf-8")
    with SessionLocal() as db:
        load_library(db, tmp_path / "exercises.json")
        rows = {e.slug: e for e in db.scalars(select(Exercise).where(Exercise.slug.in_([e["slug"] for e in library])))}
        assert rows["bodyweight-squat"].rig == RIGS["bodyweight-squat"]
        # the bad pose is left out; what was stored before (nothing, or an earlier good pose) stays
        assert (rows["dead-bug"].rig or {}).get("start", {}).get("knees") != {"flex": 500}
        # an exercise with an Everkinetic drawing carries both: the female figure needs the pose
        media = exercises.media_of(rows["barbell-squat"])
        assert media["everkinetic"] == {"id": "0122"} and media["rig"]["start"]

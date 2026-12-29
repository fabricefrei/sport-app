"""Prerendered exercise videos (data/seed/exercise_videos.json, frontend/assets/videos/): every entry points to
library exercises and to files that ship, the library load stores them, the media views and the coach's
library list carry them."""
import json
from pathlib import Path

from app.services.library import LIBRARY_FILE, VIDEOS_FILE

ROOT = Path(__file__).resolve().parents[2]
VIDEOS = json.loads(VIDEOS_FILE.read_text(encoding="utf-8"))["videos"]


def test_every_video_belongs_to_library_exercises_and_its_files_ship():
    slugs = {e["slug"] for e in json.loads(LIBRARY_FILE.read_text(encoding="utf-8"))}
    shown: list[str] = []
    assert VIDEOS
    for vid, row in VIDEOS.items():
        assert row["slugs"], vid
        assert all(s in slugs for s in row["slugs"]), vid
        files = [row[k] for k in ("male", "female") if row.get(k)]
        assert files, vid
        for f in files:
            assert (ROOT / "frontend" / "assets" / "videos" / f).is_file(), f
            still = ROOT / "frontend" / "assets" / "video-stills" / f.replace(".mp4", ".jpg")
            assert still.is_file(), still.name  # shown in lists and until the video plays
        assert row["sides"] in (None, "each", "alternating"), vid
        assert isinstance(row["hold"], bool), vid
        assert row.get("side") in (None, "left", "right"), vid
        shown += row["slugs"]
    assert len(shown) == len(set(shown))  # one video per exercise


def test_library_load_stores_videos_and_drops_one_the_file_no_longer_names(client, tmp_path):
    from sqlalchemy import select

    from app.db import SessionLocal
    from app.models import Exercise
    from app.services import exercises, planning
    from app.services.library import load_library

    library = [e for e in json.loads(LIBRARY_FILE.read_text(encoding="utf-8"))
               if e["slug"] in ("barbell-squat", "side-plank", "leg-press")]
    (tmp_path / "exercises.json").write_text(json.dumps(library), encoding="utf-8")
    (tmp_path / "exercise_videos.json").write_text(json.dumps({"videos": {
        "squat": {"slugs": ["barbell-squat"], "male": "squat-male.mp4", "female": "squat-female.mp4", "seconds": 3.0,
                  "sides": None},
        "plank": {"slugs": ["side-plank", "no-such-exercise"], "male": "plank-male.mp4", "seconds": 4.5,
                  "sides": "each", "hold": True, "side": "right"},
    }}), encoding="utf-8")
    with SessionLocal() as db:
        load_library(db, tmp_path / "exercises.json")
        rows = {e.slug: e for e in db.scalars(select(Exercise).where(Exercise.slug.in_([e["slug"] for e in library])))}
        assert exercises.media_of(rows["barbell-squat"])["video"] == {
            "male": "assets/videos/squat-male.mp4", "female": "assets/videos/squat-female.mp4", "seconds": 3.0,
            "sides": None, "hold": False}
        plank = exercises.media_of(rows["side-plank"])["video"]
        assert plank["sides"] == "each" and plank["hold"] is True and plank["side"] == "right"
        assert "video" not in exercises.media_of(rows["leg-press"])
        # the coach's library list marks exercises with a video
        lines = planning.catalogue(db, set())
        assert "barbell-squat* (barbell)" in lines and "side-plank*" in lines and "leg-press*" not in lines
        assert "* = has a video" in lines

        # the plank entry goes: its exercise loses the video, as SQL NULL
        (tmp_path / "exercise_videos.json").write_text(json.dumps({"videos": {}}), encoding="utf-8")
        load_library(db, tmp_path / "exercises.json")
        db.expire_all()
        assert db.scalar(select(Exercise.slug).where(Exercise.slug == "side-plank", Exercise.video.is_(None)))
        assert "side-plank*" not in planning.catalogue(db, set())

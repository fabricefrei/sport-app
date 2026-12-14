"""The library's muscle lists for common lifts: corrected by hand where the sources are thin
(data/seed/muscle-overrides.json, applied by scripts/build_exercise_library.py)."""
import json

from app.services.library import LIBRARY_FILE

OVERRIDES = LIBRARY_FILE.with_name("muscle-overrides.json")


def _library() -> dict[str, dict]:
    return {r["slug"]: r for r in json.loads(LIBRARY_FILE.read_text(encoding="utf-8"))}


def test_corrections_are_in_the_library_file():
    fixes, lib = json.loads(OVERRIDES.read_text(encoding="utf-8")), _library()
    for slug, group in fixes["exercises"].items():
        assert lib[slug]["primary"] == fixes[group]["primary"], slug
        assert lib[slug]["secondary"] == fixes[group]["secondary"], slug


def test_common_lifts_name_their_main_muscles():
    lib = _library()
    assert {"quadriceps", "glutes"} <= set(lib["barbell-squat"]["primary"])
    assert lib["barbell-squat"]["primary"][0] == "quadriceps"  # swaps look for the same first muscle
    assert "glutes" in lib["barbell-dead-lifts"]["primary"]
    assert "glutes" in lib["romanian-dead-lift"]["primary"]
    assert lib["barbell-lunges"]["primary"][0] == "quadriceps"
    assert lib["body-row"]["primary"][0] == "middle back"
    assert lib["hip-adduction"]["primary"] == ["adductors"]
    for r in lib.values():
        assert not set(r["primary"]) & set(r["secondary"]), r["slug"]

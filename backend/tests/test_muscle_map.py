"""The muscle map: the two drawings (scripts/build_muscle_map.py) and the names on them know every muscle of the library,
and every muscle has something to do in the exercises that are offered."""
import json
import re
from pathlib import Path

import pytest

from app.services.library import LIBRARY_FILE, MUSCLES

ROOT = Path(__file__).resolve().parents[2]
SVG = ROOT / "frontend" / "assets" / "svg"


@pytest.mark.parametrize("name", ["muscle-map.svg", "muscle-map-female.svg"])
def test_the_drawing_has_every_muscle_and_a_place_for_its_name(name):
    svg = (SVG / name).read_text(encoding="utf-8")
    shapes = dict(re.findall(r'<path data-muscle="([^"]+)" d="([^"]*)"', svg))
    places = json.loads(re.search(r"data-places='([^']+)'", svg).group(1))
    assert set(shapes) == set(places) == set(MUSCLES)
    assert all(d.startswith("M") for d in shapes.values())
    assert svg.count("<path") == len(MUSCLES) + 1  # the body itself; nothing drawn that can never light up
    assert "BodyParts3D" in svg and "CC BY 4.0" in svg


def test_every_muscle_has_a_name_on_the_map():
    script = (ROOT / "frontend/js/components/named-map.js").read_text(encoding="utf-8")
    names = re.search(r"const NAMES = \{(.*?)\n\};", script, re.S).group(1)
    assert {a or b for a, b in re.findall(r"(?:'([^']+)'|(\w+)): '", names)} == set(MUSCLES)


def test_every_muscle_is_trained_by_an_exercise_that_is_offered():
    """2026-12-29, the owner: some muscles of the back were never lit (the rotator cuff had no name in the library)."""
    shown = [e for e in json.loads(LIBRARY_FILE.read_text(encoding="utf-8")) if not e["hidden"]]
    assert {m for e in shown for m in e["primary"]} == set(MUSCLES)
    helped = {e["slug"] for e in shown if "rotator cuff" in e["secondary"]}
    assert helped >= {"pull-ups", "seated-cable-rows", "bent-over-barbell-row", "face-pull", "reverse-flyes"}


def test_the_drawing_and_the_guide_file_a_muscle_under_the_same_name():
    build = (ROOT / "scripts/build_muscle_map.py").read_text(encoding="utf-8")
    table = re.search(r"\nAPP = \{(.*?)\n\}", build, re.S).group(1)
    drawn = {key: app for app, keys in re.findall(r'"([^"]+)": \(([^)]*)\)', table) for key in re.findall(r'"(\w+)"', keys)}
    guide = (ROOT / "frontend/js/utils/muscles-list.js").read_text(encoding="utf-8")
    assert drawn == dict(re.findall(r"\{ key: '(\w+)'.*? app: '([^']+)'", guide))

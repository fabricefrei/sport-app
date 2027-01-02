"""What an exercise needs (data/seed/exercise-details.json `needs`, `library.needs`) and what a place without it offers
instead (2027-01-02, the owner: the whole back can be trained with dumbbells, a bar or a kettlebell alone)."""
import itertools
import json

import pytest
from sqlalchemy import select

from app.ai.tools import EQUIPMENT
from app.models import Exercise
from app.services import planning
from app.services.library import LIBRARY_FILE, lacking, load_library, name_at, needs_text, swap_options, uses

LIBRARY = {e["slug"]: e for e in json.loads(LIBRARY_FILE.read_text(encoding="utf-8"))}


@pytest.fixture
def db(client):
    from app.db import SessionLocal

    with SessionLocal() as session:
        load_library(session)
        yield session


def without(*kit):
    """What a place lacks that has only this."""
    return set(EQUIPMENT) - set(kit)


def possible(db, *kit):
    return [e for e in db.scalars(select(Exercise).where(Exercise.hidden.is_(False), Exercise.kind == "strength", Exercise.owner_id.is_(None)))
            if not lacking(e, without(*kit))]


def first(db, slug, *kit, taken=()):
    found = swap_options(db, db.get(Exercise, slug), without(*kit), taken=taken, limit=1)
    return found[0].slug if found else None


def test_every_item_is_known_and_every_item_is_needed():
    shown = [e for e in LIBRARY.values() if not e["hidden"]]
    asked = {i for e in shown for group in e["needs"] for i in group}
    assert asked == set(EQUIPMENT)  # a place lists nothing that no exercise uses
    assert all(group for e in LIBRARY.values() for group in e["needs"])


def test_a_lift_needs_all_of_its_things_and_one_of_each_kind(db):
    bench, row, squat = (db.get(Exercise, s) for s in ("bench-press-dumbbell", "one-arm-dumbbell-row", "barbell-squat"))
    assert lacking(bench, without("Dumbbells")) == "Bench" and not lacking(bench, without("Dumbbells", "Bench"))
    assert lacking(squat, without("Barbell")) == "Squat rack" and not lacking(squat, set())
    assert not lacking(row, without("Kettlebell")) and uses(row, without("Kettlebell")) == "Kettlebell"
    assert name_at(row, "Kettlebell") == "One-arm kettlebell row" and name_at(row, "Dumbbells") == row.name
    assert needs_text(row) == "Dumbbells or kettlebell" and needs_text(bench) == "Dumbbells, bench"
    assert not lacking(db.get(Exercise, "copenhagen-plank"), without())  # a chair does as well


@pytest.mark.parametrize("kit", [["Dumbbells"], ["Kettlebell"], ["Barbell"], ["Pull-up bar"], ["Resistance band"]])
def test_the_whole_back_can_be_trained_with_one_thing(db, kit):
    main = set(itertools.chain.from_iterable(e.primary_muscles for e in possible(db, *kit)))
    assert main >= {"lats", "middle back", "lower back", "traps"}


def test_dumbbells_and_a_band_train_every_muscle(db):
    main = set(itertools.chain.from_iterable(e.primary_muscles for e in possible(db, "Dumbbells", "Resistance band")))
    assert main >= {"quadriceps", "hamstrings", "glutes", "calves", "chest", "shoulders", "biceps", "triceps", "forearms",
                    "abdominals", "obliques", "serratus", "rotator cuff", "lats"}


def test_what_stands_in_at_home(db):
    home = ("Dumbbells", "Resistance band")
    assert first(db, "wide-grip-lat-pulldown", *home) == "band-lat-pulldown"  # the same movement
    assert first(db, "bench-press", *home) == "floor-press"  # a weight before a band before none
    assert first(db, "bench-press", "Resistance band") == "band-chest-press"
    assert first(db, "bench-press") in ("push-ups", "feet-elevated-push-up")
    # without a pull-up bar there was nothing for the pulldown: a row trains the lats too
    assert "lats" in db.get(Exercise, first(db, "wide-grip-lat-pulldown", "Dumbbells")).primary_muscles
    assert first(db, "wide-grip-lat-pulldown", "Pull-up bar") in ("chin-up", "pull-ups", "narrow-parallel-grip-chin-ups", "negative-pull-up")
    again = first(db, "bench-press", *home, taken=["floor-press"])
    assert again and again != "floor-press"


def test_the_coach_is_offered_only_what_can_be_done(db):
    text = planning.catalogue(db, without("Dumbbells"))
    ids = {w.strip("*,") for w in text.split()}
    assert "floor-press" in ids and "bench-press-dumbbell" not in ids and "band-row" not in ids
    alone = planning.catalogue(db, without("Kettlebell"))
    assert "one-arm-dumbbell-row* (kettlebell)" in alone or "one-arm-dumbbell-row (kettlebell)" in alone


def test_the_library_finds_everything_an_item_is_good_for(db):
    from app.services.exercises import search

    rows = search(db, equipment="Kettlebell", limit=600)
    assert {"one-arm-dumbbell-row", "goblet-squat", "kettlebell-swing"} <= {r["id"] for r in rows}
    assert all("Kettlebell" in r["kit"] for r in rows)
    assert "bench-press" in {r["id"] for r in search(db, equipment="Squat rack", limit=600)}

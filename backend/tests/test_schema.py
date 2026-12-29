from sqlalchemy import inspect

from app.models import Base


def test_every_model_table_exists(migrated):
    from app.db import get_engine

    existing = set(inspect(get_engine()).get_table_names())
    expected = set(Base.metadata.tables)
    assert len(expected) == 23
    assert expected <= existing


def test_per_user_tables_have_indexed_user_id(migrated):
    from app.db import get_engine

    insp = inspect(get_engine())
    for name, table in Base.metadata.tables.items():
        if name in {"exercises", "users"} or "user_id" not in table.c:
            continue
        indexed = {c for ix in insp.get_indexes(name) for c in ix["column_names"]}
        assert "user_id" in indexed, name


def test_database_address_built_from_postgres_values(monkeypatch):
    """In Docker compose sets POSTGRES_HOST=db: the address is built from the parts, any password works,
    and a DATABASE_URL left in .env (pointing at localhost) is ignored."""
    from app.config import Settings

    monkeypatch.setenv("DATABASE_URL", "postgresql+psycopg://sport:old@localhost:5432/sport")
    monkeypatch.setenv("POSTGRES_HOST", "db")
    monkeypatch.setenv("POSTGRES_PASSWORD", "p@ss/word:1")
    url = Settings(_env_file=None).db_url
    assert (url.host, url.port, url.username, url.database, url.password) == ("db", 5432, "sport", "sport", "p@ss/word:1")
    monkeypatch.delenv("POSTGRES_HOST")
    assert Settings(_env_file=None).db_url == "postgresql+psycopg://sport:old@localhost:5432/sport"


def test_library_loads_and_is_repeatable(migrated):
    """The seed file loads, a second load changes nothing, and text written later is kept."""
    from sqlalchemy import func, select

    from app.db import SessionLocal
    from app.models import Exercise
    from app.services.library import alternatives, load_library, swap_options

    with SessionLocal() as db:
        count = load_library(db)
        assert count > 400
        bench = db.get(Exercise, "bench-press")
        assert bench.source == "everkinetic" and bench.primary_muscles == ["chest"] and bench.equipment == "Barbell"
        assert bench.how and bench.kind == "strength"
        bench.what = "Written by the coach."
        db.commit()
        assert load_library(db) == count
        assert db.get(Exercise, "bench-press").what == "Written by the coach."
        assert db.scalar(select(func.count()).select_from(Exercise).where(Exercise.source != "sample")) == count
        assert db.scalar(select(func.count()).select_from(Exercise).where(Exercise.kind == "mobility")) > 100
        swaps = alternatives(db, bench, missing={"Dumbbells"})
        assert swaps and "dumbbell" not in " ".join(swaps).lower()
        # the closest first: the same movement with other equipment, loaded before the bodyweight one, then what is similar
        options = swap_options(db, db.get(Exercise, "barbell-squat"), missing=set())
        assert [e.slug for e in options[:3]] == ["goblet-squat", "squats-using-dumbbells", "smith-machine-squats"]
        order = [e.slug for e in options]
        assert order.index("front-squat-with-barbell") < order.index("bodyweight-squat") < order.index("leg-press")
        assert [e.family for e in options[:6]] == ["Squat"] * 6
        no_hack = swap_options(db, db.get(Exercise, "barbell-squat"), {"Hack squat machine"}, taken=["leg-press"])
        assert not {"hack-squat-machine", "leg-press", "barbell-squat"} & {e.slug for e in no_hack}

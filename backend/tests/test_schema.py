from sqlalchemy import inspect

from app.models import Base


def test_every_model_table_exists(migrated):
    from app.db import get_engine

    existing = set(inspect(get_engine()).get_table_names())
    expected = set(Base.metadata.tables)
    assert len(expected) == 19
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

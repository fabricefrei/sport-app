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

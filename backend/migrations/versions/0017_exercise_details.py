"""exercises: category, logging, sides, pattern, level, defaults, alternatives, hidden

Revision ID: 0017
Revises: 0016
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0017"
down_revision = "0016"
branch_labels = None
depends_on = None

TEXT = (("category", 16, "strength"), ("logging", 16, "weight_reps"), ("sides", 16, "both"), ("pattern", 24, ""),
        ("level", 16, "beginner"))


def upgrade() -> None:
    for name, size, default in TEXT:
        op.add_column("exercises", sa.Column(name, sa.String(size), nullable=False, server_default=default))
    op.add_column("exercises", sa.Column("defaults", postgresql.JSONB(), nullable=False, server_default="{}"))
    op.add_column("exercises", sa.Column("alternatives", postgresql.JSONB(), nullable=False, server_default="[]"))
    op.add_column("exercises", sa.Column("hidden", sa.Boolean(), nullable=False, server_default="false"))
    # the next start loads the real values from data/seed/exercises.json; until then stretches stay stretches
    op.execute("UPDATE exercises SET category = 'stretch', logging = 'seconds' WHERE kind = 'mobility'")


def downgrade() -> None:
    for name in ("hidden", "alternatives", "defaults", *(n for n, _, _ in TEXT)):
        op.drop_column("exercises", name)

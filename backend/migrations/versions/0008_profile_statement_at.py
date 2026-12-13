"""profiles: when the goal text was written

Revision ID: 0008
Revises: 0007
"""
import sqlalchemy as sa
from alembic import op

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("profiles", sa.Column("statement_at", sa.DateTime(timezone=True), nullable=True))
    # Existing goals: the last profile change is the best guess of when the text was written.
    op.execute("UPDATE profiles SET statement_at = changed_at WHERE statement <> ''")


def downgrade() -> None:
    op.drop_column("profiles", "statement_at")

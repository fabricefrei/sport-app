"""exercises: owner_id for exercises a user adds for themselves

Revision ID: 0018
Revises: 0017
"""
import sqlalchemy as sa
from alembic import op

revision = "0018"
down_revision = "0017"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("exercises", sa.Column("owner_id", sa.Integer(), nullable=True))
    op.create_foreign_key("exercises_owner_id_fkey", "exercises", "users", ["owner_id"], ["id"], ondelete="CASCADE")
    op.create_index("ix_exercises_owner_id", "exercises", ["owner_id"])


def downgrade() -> None:
    op.drop_index("ix_exercises_owner_id", "exercises")
    op.drop_constraint("exercises_owner_id_fkey", "exercises", type_="foreignkey")
    op.drop_column("exercises", "owner_id")

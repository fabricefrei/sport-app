"""users: when the coach draws exercises (off | missing | all)

Revision ID: 0014
Revises: 0013
"""
import sqlalchemy as sa
from alembic import op

revision = "0014"
down_revision = "0013"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("coach_drawings", sa.String(8), nullable=False, server_default="missing"))


def downgrade() -> None:
    op.drop_column("users", "coach_drawings")

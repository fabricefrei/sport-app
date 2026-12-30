"""users: training_days, whether workouts are tied to their weekday (fixed) or done in any order within the week (any)

Revision ID: 0029
Revises: 0028
"""
import sqlalchemy as sa
from alembic import op

revision = "0029"
down_revision = "0028"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("training_days", sa.String(8), nullable=False, server_default="fixed"))


def downgrade() -> None:
    op.drop_column("users", "training_days")

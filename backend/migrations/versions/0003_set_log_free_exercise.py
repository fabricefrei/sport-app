"""set_logs can record a swapped exercise that is not in the library (exercise_name, nullable slug)

Revision ID: 0003
Revises: 0002
"""
import sqlalchemy as sa
from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.alter_column("set_logs", "exercise_slug", existing_type=sa.String(length=96), nullable=True)
    op.add_column("set_logs", sa.Column("exercise_name", sa.String(length=160), nullable=True))


def downgrade() -> None:
    op.execute("update set_logs set exercise_slug = planned_exercise_slug where exercise_slug is null")
    op.drop_column("set_logs", "exercise_name")
    op.alter_column("set_logs", "exercise_slug", existing_type=sa.String(length=96), nullable=False)

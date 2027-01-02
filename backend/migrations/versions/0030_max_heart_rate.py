"""users: max_hr, the highest heart rate the user typed in or the estimate from their age (max_hr_by_age)

Revision ID: 0030
Revises: 0029
"""
import sqlalchemy as sa
from alembic import op

revision = "0030"
down_revision = "0029"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("max_hr", sa.Integer(), nullable=True))
    op.add_column("users", sa.Column("max_hr_by_age", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade() -> None:
    op.drop_column("users", "max_hr_by_age")
    op.drop_column("users", "max_hr")

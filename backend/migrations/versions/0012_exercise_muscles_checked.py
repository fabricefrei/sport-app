"""exercises: who checked the muscle lists ('' not yet, 'hand' curated file, 'coach' the AI after a program)

Revision ID: 0012
Revises: 0011
"""
import sqlalchemy as sa
from alembic import op

revision = "0012"
down_revision = "0011"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("exercises", sa.Column("muscles_checked", sa.String(16), nullable=False, server_default=""))


def downgrade() -> None:
    op.drop_column("exercises", "muscles_checked")

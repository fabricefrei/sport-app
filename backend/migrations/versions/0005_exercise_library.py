"""exercise library columns: kind, equipment, source

Revision ID: 0005
Revises: 0004
"""
import sqlalchemy as sa
from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("exercises", sa.Column("kind", sa.String(16), server_default="strength", nullable=False))
    op.add_column("exercises", sa.Column("equipment", sa.String(64), server_default="", nullable=False))
    op.add_column("exercises", sa.Column("source", sa.String(32), server_default="", nullable=False))


def downgrade() -> None:
    op.drop_column("exercises", "source")
    op.drop_column("exercises", "equipment")
    op.drop_column("exercises", "kind")

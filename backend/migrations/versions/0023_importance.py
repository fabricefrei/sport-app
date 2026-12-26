"""profiles: importance, what the coach keeps when a session gets shorter (services/importance.py)

Revision ID: 0023
Revises: 0022
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0023"
down_revision = "0022"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("profiles", sa.Column("importance", JSONB(), nullable=True))


def downgrade() -> None:
    op.drop_column("profiles", "importance")

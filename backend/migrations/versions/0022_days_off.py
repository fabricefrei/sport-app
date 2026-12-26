"""profiles: days_off (holiday, trip, ill) and last_change, what Undo of a change by hand puts back (services/by_hand.py)

Revision ID: 0022
Revises: 0021
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0022"
down_revision = "0021"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("profiles", sa.Column("days_off", JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")))
    op.add_column("profiles", sa.Column("last_change", JSONB(), nullable=True))


def downgrade() -> None:
    op.drop_column("profiles", "last_change")
    op.drop_column("profiles", "days_off")

"""exercises: prerendered loop video per exercise

Revision ID: 0016
Revises: 0015
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0016"
down_revision = "0015"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("exercises", sa.Column("video", postgresql.JSONB(), nullable=True))


def downgrade() -> None:
    op.drop_column("exercises", "video")

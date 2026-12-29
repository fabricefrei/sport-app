"""exercises: everkinetic_id and rig, users: coach_drawings removed. The line drawings and the figure the coach posed
left the app (2026-12-29): an exercise shows its video, or the muscle map. Going back brings the columns, not the poses.

Revision ID: 0028
Revises: 0027
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0028"
down_revision = "0027"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_column("exercises", "everkinetic_id")
    op.drop_column("exercises", "rig")
    op.drop_column("users", "coach_drawings")


def downgrade() -> None:
    op.add_column("users", sa.Column("coach_drawings", sa.String(8), nullable=False, server_default="missing"))
    op.add_column("exercises", sa.Column("rig", postgresql.JSONB(astext_type=sa.Text()), nullable=True))
    op.add_column("exercises", sa.Column("everkinetic_id", sa.String(64), nullable=True))

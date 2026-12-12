"""activities.external_id (Garmin activity id) so imports never duplicate an activity

Revision ID: 0004
Revises: 0003
"""
import sqlalchemy as sa
from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("activities", sa.Column("external_id", sa.String(length=64), nullable=True))
    op.create_unique_constraint("uq_activities_user_source_external", "activities", ["user_id", "source", "external_id"])


def downgrade() -> None:
    op.drop_constraint("uq_activities_user_source_external", "activities", type_="unique")
    op.drop_column("activities", "external_id")

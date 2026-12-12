"""columns the read endpoints need (gyms.note, profiles.muscle_targets, integrations.data) and moved_from nullable

Revision ID: 0002
Revises: 0001
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # 0001 declared it NOT NULL, the model (and the data) allow no value
    op.alter_column("planned_sessions", "moved_from", existing_type=sa.Date(), nullable=True)
    op.add_column("gyms", sa.Column("note", sa.Text(), server_default="", nullable=False))
    op.add_column("profiles", sa.Column("muscle_targets", postgresql.JSONB(astext_type=sa.Text()),
                                        server_default=sa.text("'[]'::jsonb"), nullable=False))
    op.add_column("integrations", sa.Column("data", postgresql.JSONB(astext_type=sa.Text()),
                                            server_default=sa.text("'{}'::jsonb"), nullable=False))


def downgrade() -> None:
    op.alter_column("planned_sessions", "moved_from", existing_type=sa.Date(), nullable=False)
    op.drop_column("integrations", "data")
    op.drop_column("profiles", "muscle_targets")
    op.drop_column("gyms", "note")

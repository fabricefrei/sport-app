"""exercises: family, the movement an exercise is one way of doing (data/seed/exercise-details.json)

Revision ID: 0027
Revises: 0026
"""
import sqlalchemy as sa
from alembic import op

revision = "0027"
down_revision = "0026"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("exercises", sa.Column("family", sa.String(48), nullable=False, server_default=""))


def downgrade() -> None:
    op.drop_column("exercises", "family")

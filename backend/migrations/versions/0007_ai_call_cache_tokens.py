"""ai_calls: prompt-cache read and write tokens

Revision ID: 0007
Revises: 0006
"""
import sqlalchemy as sa
from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("ai_calls", sa.Column("cache_read_tokens", sa.Integer(), nullable=False, server_default="0"))
    op.add_column("ai_calls", sa.Column("cache_write_tokens", sa.Integer(), nullable=False, server_default="0"))


def downgrade() -> None:
    op.drop_column("ai_calls", "cache_write_tokens")
    op.drop_column("ai_calls", "cache_read_tokens")

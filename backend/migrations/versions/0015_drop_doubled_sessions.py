"""planned_sessions: remove copies a refill added next to a session that was already done

A day refilled from the program after one of its sessions was done (or started, skipped, moved) got that session
again as "planned". The fix is in planning.save_plan; this removes the copies already made: a planned,
not-started session with the same day, kind and title as one that stays.

Revision ID: 0015
Revises: 0014
"""
from alembic import op

revision = "0015"
down_revision = "0014"
branch_labels = None
depends_on = None


SQL = """
        DELETE FROM planned_sessions p
        WHERE p.status = 'planned'
          AND NOT EXISTS (SELECT 1 FROM set_logs l WHERE l.session_id = p.id)
          AND NOT EXISTS (SELECT 1 FROM session_results r WHERE r.session_id = p.id)
          AND EXISTS (
            SELECT 1 FROM planned_sessions q
            WHERE q.user_id = p.user_id AND q.id <> p.id AND q.date = p.date AND q.kind = p.kind
              AND lower(trim(q.title)) = lower(trim(p.title))
              AND (q.status <> 'planned'
                   OR EXISTS (SELECT 1 FROM set_logs l2 WHERE l2.session_id = q.id)
                   OR EXISTS (SELECT 1 FROM session_results r2 WHERE r2.session_id = q.id)))
"""


def upgrade() -> None:
    op.execute(SQL)


def downgrade() -> None:
    pass  # the removed copies were duplicates; nothing to bring back

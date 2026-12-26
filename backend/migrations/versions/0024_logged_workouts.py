"""what was logged by hand before becomes a workout of its week (services/activities.py log)

Revision ID: 0024
Revises: 0023
"""
import sqlalchemy as sa
from alembic import op

from app.config import get_settings

revision = "0024"
down_revision = "0023"
branch_labels = None
depends_on = None


def upgrade() -> None:
    conn = op.get_bind()
    conn.execute(sa.text("""
        INSERT INTO planned_sessions (user_id, week_id, slug, date, kind, sport, title, minutes, summary, status, content)
        SELECT a.user_id, w.id, 'log-' || a.id, a.day, a.kind, left(coalesce(a.metrics->>'sport', ''), 32), a.title, a.minutes, '', 'done',
               jsonb_strip_nulls(jsonb_build_object('extra', true, 'logged', true, 'intensity', a.metrics->>'intensity'))
        FROM (SELECT *, (start AT TIME ZONE :tz)::date AS day FROM activities) a
        LEFT JOIN plan_weeks w ON w.user_id = a.user_id AND w.week_start = date_trunc('week', a.day)::date
        WHERE a.source = 'manual' AND a.matched_session_id IS NULL AND (a.metrics->>'by_hand') = 'true'
    """), {"tz": get_settings().timezone})
    conn.execute(sa.text("""
        UPDATE activities a SET matched_session_id = s.id FROM planned_sessions s
        WHERE s.user_id = a.user_id AND s.slug = 'log-' || a.id AND a.source = 'manual' AND a.matched_session_id IS NULL
    """))


def downgrade() -> None:
    op.execute("UPDATE activities SET matched_session_id = NULL WHERE matched_session_id IN "
               "(SELECT id FROM planned_sessions WHERE content->>'logged' = 'true')")
    op.execute("DELETE FROM planned_sessions WHERE content->>'logged' = 'true'")

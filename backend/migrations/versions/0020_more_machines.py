"""gym_missing_equipment: three machines are new in the library (shoulder press, ab crunch, back extension). A home
setup, where the leg press and the chest press are marked missing, does not have them either.

Revision ID: 0020
Revises: 0019
"""
from alembic import op

revision = "0020"
down_revision = "0019"
branch_labels = None
depends_on = None

NEW = ("Shoulder press machine", "Ab crunch machine", "Back extension machine")


def upgrade() -> None:
    for item in NEW:
        op.execute(f"""
            INSERT INTO gym_missing_equipment (user_id, gym_id, item)
            SELECT a.user_id, a.gym_id, '{item}' FROM gym_missing_equipment a
            JOIN gym_missing_equipment b ON b.gym_id = a.gym_id AND b.item = 'Chest press machine'
            WHERE a.item = 'Leg press machine' AND NOT EXISTS (
                SELECT 1 FROM gym_missing_equipment c WHERE c.gym_id = a.gym_id AND c.item = '{item}')""")


def downgrade() -> None:
    pass  # harmless rows: nothing reads them once the exercises are gone

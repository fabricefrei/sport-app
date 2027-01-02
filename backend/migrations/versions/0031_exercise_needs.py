"""exercises: needs, everything an exercise takes (data/seed/exercise-details.json). Gyms: the squat rack and the ab wheel
are new, the medicine ball, the Bosu ball and the reverse hyperextension machine go, because no offered exercise uses them.
A home setup (no leg press, no chest press) has no ab wheel either, and without a barbell no rack; one with a barbell keeps
its squats until the rack is marked missing.

Revision ID: 0031
Revises: 0030
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0031"
down_revision = "0030"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("exercises", sa.Column("needs", JSONB(), nullable=True))
    for item, with_it in (("Ab wheel", "Chest press machine"), ("Squat rack", "Barbell")):
        op.execute(f"""
            INSERT INTO gym_missing_equipment (user_id, gym_id, item)
            SELECT a.user_id, a.gym_id, '{item}' FROM gym_missing_equipment a
            JOIN gym_missing_equipment b ON b.gym_id = a.gym_id AND b.item = '{with_it}'
            WHERE a.item = 'Leg press machine' AND NOT EXISTS (
                SELECT 1 FROM gym_missing_equipment c WHERE c.gym_id = a.gym_id AND c.item = '{item}')""")
    op.execute("DELETE FROM gym_missing_equipment WHERE item IN ('Medicine ball', 'Bosu ball', 'Reverse hyperextension machine')")


def downgrade() -> None:
    op.drop_column("exercises", "needs")

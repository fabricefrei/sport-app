"""Start over: delete everything a user planned, logged and told the coach."""
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.models import (
    Activity, AiCall, Checkin, CoachMessage, FocusNote, Gym, GymMissingEquipment, Integration, Job, Metric,
    OwnActivity, PlannedSession, PlanWeek, Profile, Program, SessionResult, SetLog, User,
)

PER_USER_TABLES = [Checkin, Job, SetLog, SessionResult, Activity, PlannedSession, PlanWeek, GymMissingEquipment, Gym,
                   Profile, Program, FocusNote, OwnActivity, CoachMessage, Metric, Integration, AiCall]  # delete order


def clear_user_data(db: Session, user: User) -> None:
    """Everything the user planned, logged and told the coach is deleted. The login, the settings and the
    connections stay; a connected Garmin account is read again from the start at the next import."""
    for model in PER_USER_TABLES:
        if model is not Integration:
            db.execute(delete(model).where(model.user_id == user.id))
    for row in db.scalars(select(Integration).where(Integration.user_id == user.id)):
        row.data = {k: v for k, v in (row.data or {}).items() if k != "synced_until"}
    user.sports = []
    user.max_hr, user.max_hr_by_age = None, False
    db.commit()

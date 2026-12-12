from fastapi import APIRouter

from app.api.deps import CurrentUser, DbDep
from app.services import plan as svc

router = APIRouter(tags=["plan"])


@router.get("/plan/week")
def get_week(db: DbDep, user: CurrentUser, offset: int = 0):
    return svc.week_view(db, user, offset)


@router.get("/sessions/{slug}")
def get_session(slug: str, db: DbDep, user: CurrentUser):
    return svc.session_view(db, user, slug)


@router.get("/sessions/{slug}/result")
def get_session_result(slug: str, db: DbDep, user: CurrentUser):
    return svc.result_view(db, user, slug)


@router.get("/workouts/{slug}")
def get_workout(slug: str, db: DbDep, user: CurrentUser):
    return svc.workout_view(db, user, slug)

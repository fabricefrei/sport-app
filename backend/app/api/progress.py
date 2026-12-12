from fastapi import APIRouter

from app.api.deps import CurrentUser, DbDep
from app.services import progress as svc

router = APIRouter(prefix="/progress", tags=["progress"])


@router.get("")
def get_progress(db: DbDep, user: CurrentUser):
    return svc.progress_view(db, user)


@router.get("/goals")
def get_goals(db: DbDep, user: CurrentUser):
    return svc.goals_view(db, user)

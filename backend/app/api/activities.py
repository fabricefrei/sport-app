from fastapi import APIRouter

from app.api.deps import CurrentUser, DbDep
from app.services import activities as svc

router = APIRouter(prefix="/activities", tags=["activities"])


@router.get("/weeks")
def get_weeks(db: DbDep, user: CurrentUser):
    return svc.weeks_view(db, user)


@router.get("/proposal")
def get_proposal(db: DbDep, user: CurrentUser):
    return svc.proposal_view(db, user)

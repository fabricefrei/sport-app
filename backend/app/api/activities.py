from fastapi import APIRouter

from app.api.deps import CurrentUser, DbDep
from app.schemas.training import OwnActivityIn
from app.services import activities as svc
from app.services.profile import activity_fields

router = APIRouter(prefix="/activities", tags=["activities"])


@router.get("/weeks")
def get_weeks(db: DbDep, user: CurrentUser):
    return svc.weeks_view(db, user)


@router.get("/proposal")
def get_proposal(db: DbDep, user: CurrentUser):
    return svc.proposal_view(db, user)


@router.post("/proposal")
def propose(body: OwnActivityIn, db: DbDep, user: CurrentUser):
    return svc.propose(db, user, activity_fields(body.model_dump()))


@router.post("/proposal/confirm")
def confirm_proposal(db: DbDep, user: CurrentUser):
    return svc.confirm_proposal(db, user)


@router.post("/proposal/decline")
def decline_proposal(db: DbDep, user: CurrentUser):
    return svc.decline_proposal(db, user)

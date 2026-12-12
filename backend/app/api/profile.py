from fastapi import APIRouter

from app.api.deps import CurrentUser, DbDep
from app.services import profile as svc

router = APIRouter(prefix="/profile", tags=["profile"])


@router.get("")
def get_profile(db: DbDep, user: CurrentUser):
    return svc.profile_view(db, user)


@router.get("/availability")
def get_availability(db: DbDep, user: CurrentUser):
    return svc.availability_view(db, user)

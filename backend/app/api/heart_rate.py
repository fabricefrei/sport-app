from fastapi import APIRouter

from app.api.deps import CurrentUser, DbDep
from app.schemas.training import HeartRateIn
from app.services import heart_rate as svc

router = APIRouter(prefix="/heart-rate", tags=["heart rate"])


@router.get("")
def get_heart_rate(user: CurrentUser):
    return svc.view(user)


@router.put("")
def save_heart_rate(body: HeartRateIn, db: DbDep, user: CurrentUser):
    return svc.save(db, user, body.max, body.age)

from fastapi import APIRouter

from app.api.deps import CurrentUser, DbDep
from app.schemas.training import BodyWeightIn
from app.services import body_weight as svc

router = APIRouter(prefix="/body-weight", tags=["body weight"])


@router.get("")
def get_body_weight(db: DbDep, user: CurrentUser):
    return svc.view(db, user)


@router.post("")
def add_body_weight(body: BodyWeightIn, db: DbDep, user: CurrentUser):
    return svc.add(db, user, body.kg, body.date)


@router.put("/{entry_id}")
def edit_body_weight(entry_id: int, body: BodyWeightIn, db: DbDep, user: CurrentUser):
    return svc.update(db, user, entry_id, body.kg, body.date or svc.clock.today())


@router.delete("/{entry_id}")
def delete_body_weight(entry_id: int, db: DbDep, user: CurrentUser):
    return svc.delete(db, user, entry_id)

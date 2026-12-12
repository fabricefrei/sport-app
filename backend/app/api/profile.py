from fastapi import APIRouter

from app.api.deps import CurrentUser, DbDep
from app.schemas.training import AvailabilityIn, OwnActivityIn
from app.services import profile as svc

router = APIRouter(prefix="/profile", tags=["profile"])


@router.get("")
def get_profile(db: DbDep, user: CurrentUser):
    return svc.profile_view(db, user)


@router.get("/availability")
def get_availability(db: DbDep, user: CurrentUser):
    return svc.availability_view(db, user)


@router.put("/availability")
def put_availability(body: AvailabilityIn, db: DbDep, user: CurrentUser):
    return svc.set_availability(db, user, [(d.day, d.on) for d in body.days])


@router.delete("/focus-notes/{note_id}")
def drop_focus_note(note_id: str, db: DbDep, user: CurrentUser):
    return svc.drop_focus_note(db, user, note_id)


@router.post("/own-activities")
def add_own_activity(body: OwnActivityIn, db: DbDep, user: CurrentUser):
    return svc.add_own_activity(db, user, svc.activity_fields(body.model_dump()))


@router.delete("/own-activities/{activity_id}")
def remove_own_activity(activity_id: str, db: DbDep, user: CurrentUser):
    return svc.remove_own_activity(db, user, activity_id)

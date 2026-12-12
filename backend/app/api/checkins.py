from fastapi import APIRouter, Response

from app.api.deps import CurrentUser, DbDep
from app.schemas.ai import CheckinIn
from app.services import coach_ai

router = APIRouter(prefix="/checkins", tags=["checkins"])


@router.post("")
def submit(body: CheckinIn, db: DbDep, user: CurrentUser):
    return coach_ai.submit_checkin(db, user, body.option, body.note)


@router.delete("/today", status_code=204)
def undo(db: DbDep, user: CurrentUser):
    coach_ai.undo_checkin(db, user)
    return Response(status_code=204)

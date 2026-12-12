from fastapi import APIRouter

from app.api.deps import CurrentUser, DbDep
from app.schemas.ai import CoachMessageIn
from app.services import coach as svc
from app.services import coach_ai

router = APIRouter(prefix="/coach", tags=["coach"])


@router.get("/extras")
def get_extras(db: DbDep, user: CurrentUser):
    return svc.extras_view(db, user)


@router.get("/view")
def get_view(db: DbDep, user: CurrentUser):
    return svc.view(db, user)


@router.get("/messages")
def get_messages(db: DbDep, user: CurrentUser):
    return coach_ai.messages_view(db, user)


@router.post("/messages")
def send_message(body: CoachMessageIn, db: DbDep, user: CurrentUser):
    return coach_ai.send_message(db, user, body.text.strip())


@router.post("/proposal/confirm")
def confirm_proposal(db: DbDep, user: CurrentUser):
    return coach_ai.resolve_proposal(db, user, True)


@router.post("/proposal/decline")
def decline_proposal(db: DbDep, user: CurrentUser):
    return coach_ai.resolve_proposal(db, user, False)

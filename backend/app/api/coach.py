from fastapi import APIRouter, Request
from starlette.concurrency import run_in_threadpool

from app.api.deps import CurrentUser, DbDep
from app.schemas.ai import CoachMessageIn
from app.services import coach as svc
from app.services import coach_ai, voice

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


@router.get("/voice")
def voice_status(db: DbDep, user: CurrentUser):
    return voice.status(db, user)


@router.post("/voice")
async def transcribe(request: Request, db: DbDep, user: CurrentUser, language: str = ""):
    """A short recording as the raw request body (its Content-Type, e.g. audio/mp4); returns {"text": ...}."""
    if int(request.headers.get("content-length") or 0) > voice.MAX_BYTES:
        raise voice.Conflict("The recording is too long. Keep it under two minutes.")
    audio = await request.body()
    # The voice server can take a few seconds: wait for it off the event loop.
    return await run_in_threadpool(voice.transcribe, db, user, audio, request.headers.get("content-type", ""), language)

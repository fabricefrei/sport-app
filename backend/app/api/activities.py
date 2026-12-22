from fastapi import APIRouter, Request

from app.api.deps import CurrentUser, DbDep
from app.schemas.training import OwnActivityIn
from app.services import activities as svc
from app.services import fit_upload
from app.services.profile import activity_fields

router = APIRouter(prefix="/activities", tags=["activities"])


@router.get("/weeks")
def get_weeks(db: DbDep, user: CurrentUser):
    return svc.weeks_view(db, user)


@router.get("/suggestions")
def get_suggestions(db: DbDep, user: CurrentUser):
    """Weekly habits seen in the recordings, offered as fixed activities."""
    return svc.suggestions(db, user)


@router.delete("/{activity_id}", status_code=204)
def delete_activity(activity_id: int, db: DbDep, user: CurrentUser):
    svc.remove(db, user, activity_id)


@router.post("/upload")
async def upload(request: Request, db: DbDep, user: CurrentUser):
    """A recording as the raw request body (application/octet-stream): a .fit file or a ZIP holding one."""
    if int(request.headers.get("content-length") or 0) > fit_upload.MAX_BYTES:
        raise fit_upload.Conflict("The file is larger than 25 MB.")
    return fit_upload.import_file(db, user, await request.body())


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

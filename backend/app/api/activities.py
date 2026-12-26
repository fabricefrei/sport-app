from typing import Annotated

from fastapi import APIRouter, Query, Request

from app.api.deps import CurrentUser, DbDep
from app.schemas.training import DoneEditIn, LogActivityIn, OwnActivityIn
from app.services import activities as svc
from app.services import edit_done, fit_upload
from app.services.profile import activity_fields

router = APIRouter(prefix="/activities", tags=["activities"])


@router.get("/weeks")
def get_weeks(db: DbDep, user: CurrentUser, back: Annotated[int, Query(ge=0, le=520)] = 0):
    """This week and the last one, or two weeks that lie further back."""
    return svc.weeks_view(db, user, back)


@router.get("/suggestions")
def get_suggestions(db: DbDep, user: CurrentUser):
    """Weekly habits seen in the recordings, offered as fixed activities."""
    return svc.suggestions(db, user)


@router.post("/log")
def log_activity(body: LogActivityIn, db: DbDep, user: CurrentUser):
    """Something trained without a watch. {"id", "message"}; DELETE /activities/{id} takes it back."""
    return svc.log(db, user, body)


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


@router.get("/{activity_id}")
def get_activity(activity_id: int, db: DbDep, user: CurrentUser):
    """One thing that was done, with `can`: what of it can be corrected."""
    return edit_done.view(db, user, activity_id)


@router.put("/{activity_id}")
def edit_activity(activity_id: int, body: DoneEditIn, db: DbDep, user: CurrentUser):
    """Correct it. Only the fields sent change; answers like the GET."""
    return edit_done.save(db, user, activity_id, body.model_dump(exclude_unset=True))

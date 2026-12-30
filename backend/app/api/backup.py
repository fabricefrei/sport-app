"""Backups (services/backup.py): Settings › Backup, and the copy the Android app keeps on the phone."""
from fastapi import APIRouter, Request, Response
from starlette.concurrency import run_in_threadpool

from app.api.deps import CurrentUser, DbDep
from app.services import backup
from app.services.training import Conflict

router = APIRouter(prefix="/backup", tags=["backup"])


@router.get("")
def get_backup(db: DbDep, user: CurrentUser):
    return backup.view(db, user)


@router.post("")
def make_backup(db: DbDep, user: CurrentUser):
    return backup.make_now(db, user)


@router.post("/import")
async def import_backup(request: Request, db: DbDep, user: CurrentUser, look: bool = False):
    """A backup as the raw request body. `look` only says what is in it."""
    if int(request.headers.get("content-length") or 0) > backup.MOST_BYTES:
        raise Conflict("The file is too large for a backup.")
    data = await request.body()
    return await run_in_threadpool(backup.look_into if look else backup.put_back, db, user, data)


@router.post("/files/{name}/restore")
def restore_backup(name: str, db: DbDep, user: CurrentUser):
    return backup.put_back(db, user, name=name)


@router.get("/files/{name}")
def get_backup_file(name: str, db: DbDep, user: CurrentUser):
    """The Android app and the browser's Export load it."""
    data = backup.copy_of(db, user, name)
    return Response(data, media_type="application/zip",
                    headers={"Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "no-store"})

"""Backups (services/backup.py): Settings › Backup, and the copy the Android app keeps on the phone."""
from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, Field

from app.api.deps import CurrentUser, DbDep
from app.services import backup

router = APIRouter(prefix="/backup", tags=["backup"])


class BackupPasswordIn(BaseModel):
    password: str = Field(max_length=256)


@router.get("")
def get_backup(db: DbDep, user: CurrentUser):
    return backup.view(db, user)


@router.post("")
def make_backup(db: DbDep, user: CurrentUser):
    return backup.make_now(db, user)


@router.put("/password")
def set_backup_password(body: BackupPasswordIn, db: DbDep, user: CurrentUser):
    try:
        return backup.set_password(db, user, body.password)
    except backup.BackupError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.get("/files/{name}")
def get_backup_file(name: str, db: DbDep, user: CurrentUser):
    """Encrypted with the password above. The Android app and the browser's Save a copy load it."""
    data = backup.copy_of(db, user, name)
    file_name = name.removesuffix(".zip") + ".backup"
    return Response(data, media_type="application/octet-stream",
                    headers={"Content-Disposition": f'attachment; filename="{file_name}"', "Cache-Control": "no-store"})

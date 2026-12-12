from fastapi import APIRouter

from app.api.deps import CurrentUser, DbDep
from app.services import coach as svc

router = APIRouter(prefix="/coach", tags=["coach"])


@router.get("/extras")
def get_extras(db: DbDep, user: CurrentUser):
    return svc.extras_view(db, user)


@router.get("/view")
def get_view(db: DbDep, user: CurrentUser):
    return svc.view(db, user)

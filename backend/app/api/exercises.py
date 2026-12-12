from fastapi import APIRouter

from app.api.deps import CurrentUser, DbDep
from app.services import exercises as svc

router = APIRouter(prefix="/exercises", tags=["exercises"])


# "/media" must come before "/{slug}" or it would be read as a slug.
@router.get("/media")
def get_all_media(db: DbDep, user: CurrentUser, ids: str = ""):
    """`ids`: comma-separated slugs (a session's exercises). Without it: every exercise that has a drawing."""
    return svc.all_media_view(db, [i for i in ids.split(",") if i][:60] or None)


@router.get("")
def search(db: DbDep, user: CurrentUser, q: str = "", muscle: str = "", kind: str = ""):
    return svc.search(db, q, muscle, kind)


@router.get("/{slug}")
def get_exercise(slug: str, db: DbDep, user: CurrentUser):
    return svc.exercise_view(db, user, slug)


@router.get("/{slug}/media")
def get_media(slug: str, db: DbDep, user: CurrentUser):
    return svc.media_view(db, slug)

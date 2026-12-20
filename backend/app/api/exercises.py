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
def search(db: DbDep, user: CurrentUser, q: str = "", muscle: str = "", kind: str = "", category: str = "",
           pattern: str = "", equipment: str = "", video: bool = False, limit: int = 40):
    """`limit` up to 600: the Exercises screen loads the whole library once and filters on the phone."""
    return svc.search(db, q, muscle, kind, max(1, min(limit, 600)), category, pattern, equipment, video)


@router.get("/{slug}")
def get_exercise(slug: str, db: DbDep, user: CurrentUser):
    return svc.exercise_view(db, user, slug)


@router.get("/{slug}/media")
def get_media(slug: str, db: DbDep, user: CurrentUser):
    return svc.media_view(db, slug)

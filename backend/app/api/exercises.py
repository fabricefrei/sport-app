from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.api.deps import CurrentUser, DbDep
from app.services import exercises as svc

router = APIRouter(prefix="/exercises", tags=["exercises"])


class OwnExercise(BaseModel):
    """An exercise a user adds for themselves. Only they see and plan it."""
    name: str = Field(min_length=2, max_length=80)
    category: Literal["strength", "hold", "stretch", "mobility"] = "strength"
    logging: Literal["weight_reps", "reps", "seconds"] = "weight_reps"
    sides: Literal["both", "each", "alternating"] = "both"
    pattern: Literal["squat", "hinge", "lunge", "push_horizontal", "push_vertical", "pull_horizontal", "pull_vertical",
                     "carry", "core", "isolation", ""] = ""
    equipment: str = Field(default="", max_length=64)
    primary: list[str] = Field(min_length=1, max_length=3)
    secondary: list[str] = Field(default_factory=list, max_length=4)
    what: str = Field(default="", max_length=500)
    how: list[str] = Field(default_factory=list, max_length=10)


# "/media" and "/unlisted" must come before "/{slug}" or they would be read as a slug.
@router.get("/media")
def get_all_media(db: DbDep, user: CurrentUser, ids: str = ""):
    """`ids`: comma-separated slugs (a session's exercises). Without it: every exercise that has a drawing."""
    return svc.all_media_view(db, [i for i in ids.split(",") if i][:60] or None, user)


@router.get("/unlisted")
def get_unlisted(db: DbDep, user: CurrentUser):
    """Used but not in the shared library: own exercises that were planned or logged, and swaps logged by name.
    Only for the first account (it looks after the library); 409 for the others."""
    return svc.unlisted(db, user)


@router.get("")
def search(db: DbDep, user: CurrentUser, q: str = "", muscle: str = "", kind: str = "", category: str = "",
           pattern: str = "", equipment: str = "", video: bool = False, limit: int = 40):
    """`limit` up to 600: the Exercises screen loads the whole library once and filters on the phone."""
    return svc.search(db, q, muscle, kind, max(1, min(limit, 600)), category, pattern, equipment, video, user.id)


def _checked(fn, *args):
    try:
        return fn(*args)
    except ValueError as err:
        raise HTTPException(status_code=422, detail=str(err)) from err


@router.post("", status_code=201)
def create_own(body: OwnExercise, db: DbDep, user: CurrentUser):
    return _checked(svc.create_own, db, user, body)


@router.get("/{slug}")
def get_exercise(slug: str, db: DbDep, user: CurrentUser):
    return svc.exercise_view(db, user, slug)


@router.put("/{slug}")
def update_own(slug: str, body: OwnExercise, db: DbDep, user: CurrentUser):
    return _checked(svc.update_own, db, user, slug, body)


@router.delete("/{slug}", status_code=204)
def delete_own(slug: str, db: DbDep, user: CurrentUser):
    svc.delete_own(db, user, slug)


@router.get("/{slug}/media")
def get_media(slug: str, db: DbDep, user: CurrentUser):
    return svc.media_view(db, slug, user)

from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.api.deps import CurrentUser, DbDep
from app.services import exercise_requests as wishes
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
    family: str = Field(default="", max_length=48)  # one of the library's, or none
    equipment: str = Field(default="", max_length=64)
    primary: list[str] = Field(min_length=1, max_length=3)
    secondary: list[str] = Field(default_factory=list, max_length=4)
    what: str = Field(default="", max_length=500)
    how: list[str] = Field(default_factory=list, max_length=10)


class ExerciseWish(BaseModel):
    """An exercise the library lacks, asked for by name."""
    name: str = Field(min_length=2, max_length=80)
    note: str = Field(default="", max_length=500)


class WishKey(BaseModel):
    key: str = Field(min_length=1, max_length=128)


# "/media" and "/requests" must come before "/{slug}" or they would be read as a slug.
@router.get("/media")
def get_all_media(db: DbDep, user: CurrentUser, ids: str = ""):
    """`ids`: comma-separated slugs (a session's exercises). Without it: every exercise that has a drawing."""
    return svc.all_media_view(db, [i for i in ids.split(",") if i][:60] or None, user)


@router.get("/requests")
def get_requests(db: DbDep, user: CurrentUser):
    """`items`: what the user asked for; for the first account (`admin`, it looks after the library) what everyone
    asked for, added for themselves or logged by name in a swap."""
    return wishes.view(db, user)


@router.post("/requests", status_code=201)
def add_request(body: ExerciseWish, db: DbDep, user: CurrentUser):
    return wishes.add(db, user, body.name, body.note)


@router.post("/requests/remove")
def remove_request(body: WishKey, db: DbDep, user: CurrentUser):
    return wishes.remove(db, user, body.key)


@router.get("/requests/export")
def export_requests(db: DbDep, user: CurrentUser):
    """The collected list in the shape of data/seed/extra-exercises.json, without names. First account only (409)."""
    return wishes.export(db, user)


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

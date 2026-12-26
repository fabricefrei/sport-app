from typing import Any, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.api.deps import CurrentUser, DbDep
from app.services import sports as svc
from app.services.plan import NotFound

router = APIRouter(prefix="/sports", tags=["sports"])


class OwnSport(BaseModel):
    """A sport the list lacks. Only the user sees it."""
    name: str = Field(min_length=2, max_length=40)
    kind: Literal["endurance", "mobility", "other"] = "other"
    effort: Literal["light", "medium", "hard"] = "medium"
    icon: str = Field(default="user", pattern=r"^[a-z0-9-]{1,40}$")  # a symbol of assets/icons/tabler.svg


def _checked(fn: Any, *args: Any) -> dict[str, Any]:
    try:
        return fn(*args)
    except ValueError as err:
        raise HTTPException(status_code=422, detail=str(err)) from err
    except LookupError as err:
        raise NotFound(str(err)) from err


@router.get("")
def get_sports(db: DbDep, user: CurrentUser):
    """The user's own sports and the calories of an hour of every sport. The list itself is in the web app
    (js/utils/sports-list.js)."""
    return svc.view(db, user)


@router.post("", status_code=201)
def add_sport(body: OwnSport, db: DbDep, user: CurrentUser):
    return _checked(svc.save_own, db, user, body)


@router.put("/{key}")
def change_sport(key: str, body: OwnSport, db: DbDep, user: CurrentUser):
    return _checked(svc.save_own, db, user, body, key)


@router.delete("/{key}")
def delete_sport(key: str, db: DbDep, user: CurrentUser):
    """What was done of it stays as it is."""
    return _checked(svc.delete_own, db, user, key)


@router.post("/{key}/restore")
def restore_sport(key: str, db: DbDep, user: CurrentUser):
    return _checked(svc.restore_own, db, user, key)

from typing import Annotated

from fastapi import Cookie, Depends, HTTPException
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import User
from app.services.auth import COOKIE_NAME, user_for_token

DbDep = Annotated[Session, Depends(get_db)]


def current_user(db: DbDep, session: Annotated[str | None, Cookie(alias=COOKIE_NAME)] = None) -> User:
    user = user_for_token(db, session) if session else None
    if user is None:
        raise HTTPException(status_code=401, detail="Not signed in")
    return user


CurrentUser = Annotated[User, Depends(current_user)]

from typing import Annotated

from fastapi import APIRouter, Cookie, HTTPException, Response

from app.api.deps import CurrentUser, DbDep
from app.config import get_settings
from app.schemas.auth import AuthOut, LoginIn, UserOut
from app.services import auth as svc

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/login", response_model=AuthOut, response_model_by_alias=True)
def login(body: LoginIn, response: Response, db: DbDep):
    user = svc.authenticate(db, body.username, body.password)
    if user is None:
        raise HTTPException(status_code=401, detail="Wrong username or password")
    s = get_settings()
    token = svc.create_session(db, user, s.session_days)
    response.set_cookie(
        svc.COOKIE_NAME, token, max_age=s.session_days * 86400, httponly=True,
        samesite="lax", secure=s.cookie_secure, path="/",
    )
    return AuthOut(user=UserOut.model_validate(user))


@router.post("/logout", status_code=204)
def logout(response: Response, db: DbDep, session: Annotated[str | None, Cookie(alias=svc.COOKIE_NAME)] = None):
    if session:
        svc.delete_session(db, session)
    response.delete_cookie(svc.COOKIE_NAME, path="/")
    response.status_code = 204


@router.get("/me", response_model=AuthOut, response_model_by_alias=True)
def me(user: CurrentUser):
    return AuthOut(user=UserOut.model_validate(user))

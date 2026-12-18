from typing import Annotated

from fastapi import APIRouter, Cookie, HTTPException, Response
from sqlalchemy import text

from app.api.deps import CurrentUser, DbDep
from app.config import get_settings
from app.schemas.auth import AuthOut, LoginIn, PasswordIn, SignupIn, SignupStatus, UserOut
from app.services import accounts
from app.services import auth as svc

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/login", response_model=AuthOut, response_model_by_alias=True)
def login(body: LoginIn, response: Response, db: DbDep):
    user = svc.authenticate(db, body.username, body.password)
    if user is None:
        # Never creates an account: sign-up is its own endpoint.
        raise HTTPException(status_code=401, detail="Wrong username or password")
    return _signed_in(db, user, response)


def _signed_in(db, user, response: Response) -> AuthOut:
    s = get_settings()
    token = svc.create_session(db, user, s.session_days)
    response.set_cookie(
        svc.COOKIE_NAME, token, max_age=s.session_days * 86400, httponly=True,
        samesite="lax", secure=s.cookie_secure, path="/",
    )
    return AuthOut(user=UserOut.model_validate(user))


@router.get("/signup", response_model=SignupStatus)
def signup_status(db: DbDep):
    """Whether the start screen may create an account: only while the app has none."""
    return SignupStatus(open=accounts.signup_open(db))


@router.post("/signup", response_model=AuthOut, response_model_by_alias=True)
def signup(body: SignupIn, response: Response, db: DbDep):
    db.execute(text("lock table users in exclusive mode"))  # two first sign-ups at once: only one wins
    if not accounts.signup_open(db):
        raise HTTPException(
            status_code=403,
            detail="Sign-up is closed. Someone who already has an account adds you under Settings › Account.",
        )
    try:
        user = accounts.create(db, body.username, body.password, body.display_name)
    except accounts.AccountError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    return _signed_in(db, user, response)


@router.post("/logout", status_code=204)
def logout(response: Response, db: DbDep, session: Annotated[str | None, Cookie(alias=svc.COOKIE_NAME)] = None):
    if session:
        svc.delete_session(db, session)
    response.delete_cookie(svc.COOKIE_NAME, path="/")
    response.status_code = 204


@router.get("/me", response_model=AuthOut, response_model_by_alias=True)
def me(user: CurrentUser):
    return AuthOut(user=UserOut.model_validate(user))


@router.post("/clear-data", status_code=204)
def clear_data(body: PasswordIn, db: DbDep, user: CurrentUser):
    """Start over with an empty app (asks for the password again). Login, settings and connections stay."""
    from app.services.start_over import clear_user_data

    if not svc.verify_password(body.password, user.password_hash):
        raise HTTPException(status_code=403, detail="Wrong password. Nothing was deleted.")
    clear_user_data(db, user)
    return Response(status_code=204)

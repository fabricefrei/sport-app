from typing import Annotated

from fastapi import APIRouter, Cookie, HTTPException, Response

from app.api.deps import CurrentUser, DbDep
from app.schemas.auth import AccountIn, AccountOut, AccountUpdateIn, AuthOut, PasswordChangeIn, PasswordIn, UserOut
from app.services import accounts as svc
from app.services.auth import COOKIE_NAME, verify_password

router = APIRouter(prefix="/accounts", tags=["accounts"])


def _out(users, me) -> list[AccountOut]:
    return [AccountOut(id=u.id, username=u.username, display_name=u.display_name, is_me=u.id == me.id) for u in users]


@router.get("", response_model=list[AccountOut], response_model_by_alias=True)
def list_accounts(db: DbDep, user: CurrentUser):
    return _out(svc.list_all(db), user)


@router.post("", response_model=list[AccountOut], response_model_by_alias=True)
def add_account(body: AccountIn, db: DbDep, user: CurrentUser):
    """Add a person (for example a partner). Only someone already signed in can do this."""
    try:
        svc.create(db, body.username, body.password, body.display_name)
    except svc.AccountError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    return _out(svc.list_all(db), user)


@router.post("/{account_id}/delete", response_model=list[AccountOut], response_model_by_alias=True)
def delete_account(account_id: int, body: PasswordIn, db: DbDep, user: CurrentUser):
    """Delete another account with all its data. Asks for your own password; your own account is not deleted here."""
    if not verify_password(body.password, user.password_hash):
        raise HTTPException(status_code=403, detail="Wrong password. Nothing was deleted.")
    if account_id == user.id:
        raise HTTPException(status_code=400, detail="You cannot delete the account you are signed in with.")
    if account_id not in {u.id for u in svc.list_all(db)}:
        raise HTTPException(status_code=404, detail="Not found")
    svc.remove(db, account_id)
    return _out(svc.list_all(db), user)


@router.put("/me", response_model=AuthOut, response_model_by_alias=True)
def update_me(body: AccountUpdateIn, db: DbDep, user: CurrentUser):
    """Your own account: user name, the name the app shows, the body map, when the coach draws exercises and
    whether it writes a note after a workout."""
    try:
        svc.update(db, user, body.username, body.display_name, body.body_map, body.coach_drawings, body.coach_note)
    except svc.AccountError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    return AuthOut(user=UserOut.model_validate(user))


@router.post("/me/password", status_code=204)
def change_password(
    body: PasswordChangeIn, db: DbDep, user: CurrentUser,
    session: Annotated[str | None, Cookie(alias=COOKIE_NAME)] = None,
):
    """New password. This login stays; every other login of the account is signed out."""
    try:
        svc.change_password(db, user, body.current_password, body.new_password, session)
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e)) from e
    except svc.AccountError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    return Response(status_code=204)

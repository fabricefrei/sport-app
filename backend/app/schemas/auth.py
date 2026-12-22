from typing import Literal

from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel


class LoginIn(BaseModel):
    username: str
    password: str


class PasswordIn(BaseModel):
    password: str


class UserOut(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, from_attributes=True)
    id: int
    username: str
    display_name: str
    body_map: str = "male"
    coach_drawings: str = "missing"
    coach_note: bool = False


class AuthOut(BaseModel):
    user: UserOut


class SignupIn(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)
    username: str
    password: str
    display_name: str = ""


class AccountIn(SignupIn):
    pass


class SignupStatus(BaseModel):
    open: bool


class AccountOut(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)
    id: int
    username: str
    display_name: str
    is_me: bool


class AccountUpdateIn(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)
    username: str | None = None
    display_name: str | None = None
    body_map: Literal["male", "female"] | None = None
    coach_drawings: Literal["off", "missing", "all"] | None = None
    coach_note: bool | None = None


class PasswordChangeIn(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)
    current_password: str
    new_password: str

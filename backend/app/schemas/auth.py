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


class AuthOut(BaseModel):
    user: UserOut

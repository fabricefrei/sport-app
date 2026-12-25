from typing import Literal

from pydantic import BaseModel, Field, field_validator


class CheckinIn(BaseModel):
    option: Literal["weak", "strong", "short", "sore", "poor-sleep"]
    note: str | None = Field(default=None, max_length=200)  # e.g. "40 minutes" or "left calf"


class CoachMessageIn(BaseModel):
    text: str = Field(min_length=1, max_length=8000)  # MAX_MESSAGE in frontend/js/pages/coach.js says the same


class AiSettingsIn(BaseModel):
    """Only what is given changes. There is no key field: keys live in the server's .env."""

    mode: Literal["ai", "manual"] | None = None
    provider: Literal["anthropic", "openai_compatible"] | None = None
    model: str | None = Field(default=None, max_length=128)
    baseUrl: str | None = Field(default=None, max_length=256)

    @field_validator("baseUrl")
    @classmethod
    def _url(cls, v: str | None) -> str | None:
        if v and not v.strip().startswith(("http://", "https://")):
            raise ValueError("The server URL must start with http:// or https://")
        return v

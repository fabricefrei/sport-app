from functools import lru_cache

from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "postgresql+psycopg://sport:sport@localhost:5432/sport"

    # Time zone for "today", weekday labels and clock times shown to the user.
    timezone: str = "Europe/Zurich"

    # Session cookie
    cookie_secure: bool = False
    session_days: int = 30

    # Dev only: a folder (e.g. ../frontend) to serve at / so API and frontend share one origin.
    serve_frontend_dir: str = ""

    # AI defaults; each user can override provider, model and base URL in settings.
    ai_provider: str = "anthropic"
    ai_model: str = "claude-opus-5-5"
    ai_base_url: str = ""
    # Seconds a user waits at most: chat and check-ins, and the quick calls (connection test, next weights).
    ai_timeout_seconds: float = 90.0
    ai_quick_timeout_seconds: float = 25.0
    anthropic_api_key: SecretStr = SecretStr("")  # declared only; SecretStr keeps it out of logs
    # Key for the OpenAI-compatible provider (e.g. Infomaniak, Scaleway); local servers need none.
    openai_compatible_api_key: SecretStr = SecretStr("")


@lru_cache
def get_settings() -> Settings:
    return Settings()

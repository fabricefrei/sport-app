from functools import lru_cache

from pydantic import SecretStr
from sqlalchemy import URL
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # Outside Docker: the full address. In Docker, compose sets POSTGRES_HOST=db and the address is built
    # from the POSTGRES_* values instead (see `db_url`), so a DATABASE_URL left over in .env cannot break it.
    database_url: str = "postgresql+psycopg://sport:sport@localhost:5432/sport"
    postgres_host: str = ""
    postgres_port: int = 5432
    postgres_user: str = "sport"
    postgres_password: SecretStr = SecretStr("")
    postgres_db: str = "sport"

    # Time zone for "today", weekday labels and clock times shown to the user.
    timezone: str = "Europe/Zurich"

    # Session cookie
    cookie_secure: bool = False
    session_days: int = 30

    # Dev only: a folder (e.g. ../frontend) to serve at / so API and frontend share one origin.
    serve_frontend_dir: str = ""

    # AI defaults; each user can override provider, model and base URL in settings.
    ai_provider: str = "anthropic"
    ai_model: str = "claude-sonnet-5-5"
    ai_base_url: str = ""
    # Seconds a user waits at most: chat and check-ins, and the quick calls (connection test, next weights).
    ai_timeout_seconds: float = 90.0
    ai_quick_timeout_seconds: float = 25.0
    ai_plan_timeout_seconds: float = 300.0  # one provider call while planning a week (runs in the background)
    anthropic_api_key: SecretStr = SecretStr("")  # declared only; SecretStr keeps it out of logs
    # Key for the OpenAI-compatible provider (e.g. Infomaniak, Scaleway); local servers need none.
    openai_compatible_api_key: SecretStr = SecretStr("")

    # Voice input in the coach (optional): any server with the OpenAI-compatible /audio/transcriptions
    # endpoint, e.g. a self-hosted Whisper on the NAS or a Swiss/EU host. Empty VOICE_BASE_URL = off.
    voice_base_url: str = ""
    voice_model: str = ""
    voice_api_key: SecretStr = SecretStr("")
    voice_timeout_seconds: float = 30.0

    # Garmin import (Personal API). Keys, original recordings and raw JSON live here (a Docker volume).
    garmin_data_dir: str = "/srv/garmin"
    garmin_sync_minutes: int = 30  # worker interval
    garmin_history_days: int = 90  # how far back the first import reaches


    @property
    def db_url(self) -> URL | str:
        """The database address the app uses. URL.create escapes any character in the password."""
        if self.postgres_host:
            return URL.create("postgresql+psycopg", self.postgres_user, self.postgres_password.get_secret_value(),
                              self.postgres_host, self.postgres_port, self.postgres_db)
        return self.database_url


@lru_cache
def get_settings() -> Settings:
    return Settings()

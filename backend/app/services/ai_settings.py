"""AI provider cards: per-user settings with defaults from the app settings. Never returns keys."""
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import AiCall, User, UserSettings
from app.services import clock, fmt

LABELS = {"anthropic": "Claude (Anthropic API)", "openai_compatible": "Self-hosted (OpenAI-compatible)"}


def effective_settings(db: Session, user: User) -> dict[str, str]:
    """Provider, model and base URL in force for this user (user setting, else .env default)."""
    s = get_settings()
    row = db.scalar(select(UserSettings).where(UserSettings.user_id == user.id))
    return {
        "mode": (row.ai_mode if row else None) or "ai",
        "provider": (row.ai_provider if row else None) or s.ai_provider,
        "model": (row.ai_model if row else None) or s.ai_model,
        "base_url": (row.ai_base_url if row else None) or s.ai_base_url,
    }


def _real_key(value: str) -> bool:
    """The placeholder from .env.example is not a key."""
    return bool(value) and not value.startswith("your-")


def providers_view(db: Session, user: User) -> dict[str, Any]:
    s = get_settings()
    eff = effective_settings(db, user)
    month_start = clock.now().replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    calls = db.scalar(select(func.count()).select_from(AiCall).where(
        AiCall.user_id == user.id, AiCall.provider == "anthropic", AiCall.created_at >= month_start)) or 0
    a_model = eff["model"] if eff["provider"] == "anthropic" else s.ai_model
    anthropic = {
        "label": LABELS["anthropic"],
        "status": "Key set" if _real_key(s.anthropic_api_key.get_secret_value()) else "No API key",
        "detail": f"Model: {fmt.model_name(a_model)} · {calls} call{"" if calls == 1 else "s"} this month · "
                  "the data each planning call needs is sent to Anthropic.",
    }
    own = eff["provider"] == "openai_compatible"
    configured = own and bool(eff["base_url"])
    detail = "Ollama, llama.cpp server, vLLM or LM Studio in your network. Nothing leaves your network."
    if configured:
        detail = f"Model: {eff['model']} · {eff['base_url']}. " + detail
    return {
        "anthropic": anthropic,
        "self-hosted": {"label": LABELS["openai_compatible"],
                        "status": "Not tested" if configured else "Not set up", "detail": detail},
    }


PROVIDERS = ("anthropic", "openai_compatible")


def settings_view(db: Session, user: User) -> dict[str, str]:
    """Mode, provider, model and server URL in force. Never any key: keys stay in the server's .env."""
    eff = effective_settings(db, user)
    return {"mode": eff["mode"], "provider": eff["provider"], "model": eff["model"], "baseUrl": eff["base_url"]}


def update_settings(db: Session, user: User, *, mode: str | None, provider: str | None, model: str | None,
                    base_url: str | None) -> dict[str, str]:
    """Change only what is given. Switching mode never touches plans, logs or notes."""
    row = db.scalar(select(UserSettings).where(UserSettings.user_id == user.id))
    if row is None:
        row = UserSettings(user_id=user.id, ai_mode="ai")
        db.add(row)
    if mode is not None:
        row.ai_mode = mode
    if provider is not None:
        row.ai_provider = provider
    if model is not None:
        row.ai_model = model.strip() or None
    if base_url is not None:
        row.ai_base_url = base_url.strip() or None
    db.commit()
    return settings_view(db, user)

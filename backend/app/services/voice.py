"""Voice input for the coach: a short recording becomes text in the message box (never sent on its own).

The server is set in .env (VOICE_BASE_URL, VOICE_MODEL, VOICE_API_KEY); without it the feature is off.
The audio goes to that server and nowhere else, and is not stored. Manual mode makes no call.
"""
from typing import Any

from sqlalchemy.orm import Session

from app.ai import planner
from app.ai.planner import ManualModeError, PlannerError, UserContext
from app.ai.providers import ProviderError
from app.ai.providers.speech import Transcriber
from app.config import get_settings
from app.models import User
from app.services.coach import leaves_network
from app.services.coach_ai import AiOff, AiUnavailable, _recorder, ai_on
from app.services.training import Conflict

MAX_BYTES = 10 * 1024 * 1024  # about 10 minutes of AAC; the app stops a recording after 2
LANGUAGES = {"de", "en"}  # empty: the model detects the language
# What browsers record: Safari on iPhone records MP4/AAC, Chrome and Firefox WebM/Opus.
EXTENSIONS = {"audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/aac": "aac", "audio/webm": "webm",
              "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/wav": "wav", "audio/x-wav": "wav"}


def status(db: Session, user: User) -> dict[str, Any]:
    """Whether the mic button works, and where the audio would go (never the key)."""
    s = get_settings()
    if not ai_on(db, user):
        return {"available": False, "reason": "Voice input is part of the coach, which is off in manual mode."}
    if not (s.voice_base_url and s.voice_model):
        return {"available": False, "reason": "Voice input is not set up on the server yet "
                "(VOICE_BASE_URL and VOICE_MODEL in .env). Your keyboard’s microphone key works in the box."}
    return {"available": True, "model": s.voice_model,
            "leavesNetwork": leaves_network("openai_compatible", s.voice_base_url)}


def transcribe(db: Session, user: User, audio: bytes, content_type: str, language: str) -> dict[str, str]:
    if not ai_on(db, user):
        raise AiOff("Voice input is off in manual mode.")
    s = get_settings()
    if not (s.voice_base_url and s.voice_model):
        raise Conflict(status(db, user)["reason"])
    if not audio:
        raise Conflict("The recording was empty. Hold the phone closer and try again.")
    if len(audio) > MAX_BYTES:
        raise Conflict("The recording is too long. Keep it under two minutes.")
    language = (language or "").strip().lower()
    if language and language not in LANGUAGES:
        raise Conflict("Voice input understands German (de) and English (en).")
    mime = (content_type or "").split(";")[0].strip().lower()
    if mime not in EXTENSIONS:
        raise Conflict("This kind of recording cannot be read. Try again in Safari or Chrome.")
    try:
        transcriber = Transcriber(s.voice_model, s.voice_base_url, s.voice_api_key.get_secret_value() or None,
                                  s.voice_timeout_seconds)
    except ProviderError as e:
        raise AiUnavailable(str(e)) from e
    size_kb = max(1, round(len(audio) / 1024))
    record = _recorder(db, user, f"One voice recording ({size_kb} KB {mime}), not stored")
    try:
        text = planner.transcribe(UserContext(user.id, "ai"), audio, f"voice.{EXTENSIONS[mime]}", mime,
                                  language or None, record, transcriber=transcriber)
    except ManualModeError as e:
        raise AiOff(str(e)) from e
    except PlannerError as e:
        raise AiUnavailable(str(e)) from e
    if not text:
        raise Conflict("Nothing was understood. Try again a little louder.")
    return {"text": text}

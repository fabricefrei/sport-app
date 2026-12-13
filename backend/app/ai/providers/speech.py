"""Speech to text through any server with the OpenAI-compatible `/audio/transcriptions` endpoint.

That one shape covers a self-hosted Whisper on the NAS (speaches, whisper.cpp server, LocalAI),
Swiss/EU hosts (Infomaniak, OVHcloud, Scaleway) and OpenAI itself. Anthropic has no speech to text.
"""

from __future__ import annotations

from typing import Any

import openai

from .base import ProviderError


class Transcriber:
    name = "voice"

    def __init__(self, model: str, base_url: str, api_key: str | None = None, timeout: float | None = None,
                 *, client: Any = None) -> None:
        if not base_url:
            raise ProviderError("Voice input needs a server address", code="config")
        if not model:
            raise ProviderError("Voice input needs a model name", code="config")
        self.model = model
        self.client = client or openai.OpenAI(base_url=base_url, api_key=api_key or "not-needed", max_retries=1,
                                              **({"timeout": timeout} if timeout else {}))

    def transcribe(self, audio: bytes, filename: str, mime: str, language: str | None = None) -> str:
        """The spoken text. `language` is an ISO 639-1 code; None lets the model detect it."""
        kwargs: dict[str, Any] = {"model": self.model, "file": (filename, audio, mime), "response_format": "json"}
        if language:
            kwargs["language"] = language
        try:
            result = self.client.audio.transcriptions.create(**kwargs)
        except openai.APIConnectionError as e:
            raise ProviderError("The voice server could not be reached", code="connection") from e
        except openai.APIStatusError as e:
            raise ProviderError(f"The voice server answered {e.status_code}: {e.message}", code="status") from e
        except openai.OpenAIError as e:
            raise ProviderError(str(e), code="provider_error") from e
        text = result if isinstance(result, str) else getattr(result, "text", "")
        return (text or "").strip()

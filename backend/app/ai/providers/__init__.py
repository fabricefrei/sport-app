from __future__ import annotations

from .base import Message, Provider, ProviderError, ProviderResponse, ToolCall, ToolDef, ToolResult, Usage

PROVIDER_NAMES = ("anthropic", "openai_compatible")


def get_provider(
    name: str,
    model: str | None = None,
    base_url: str | None = None,
    api_key: str | None = None,
    timeout: float | None = None,
    max_retries: int | None = None,
) -> Provider:
    """Build a provider from per-user settings (defaults come from .env, resolved by the caller)."""
    if name == "anthropic":
        from .anthropic import AnthropicProvider

        return AnthropicProvider(model=model, api_key=api_key, base_url=base_url, timeout=timeout,
                                 max_retries=max_retries)
    if name == "openai_compatible":
        from .openai_compatible import OpenAICompatibleProvider

        if not base_url:
            raise ProviderError("openai_compatible needs a base URL", code="config")
        return OpenAICompatibleProvider(model=model or "", base_url=base_url, api_key=api_key, timeout=timeout,
                                        max_retries=max_retries)
    raise ProviderError(f"Unknown AI provider {name!r}; expected one of {PROVIDER_NAMES}", code="config")


__all__ = [
    "Message", "Provider", "ProviderError", "ProviderResponse", "ToolCall", "ToolDef", "ToolResult",
    "Usage", "get_provider", "PROVIDER_NAMES",
]

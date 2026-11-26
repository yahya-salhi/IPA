from ..config import EngineSettings
from .base import (
    EmbeddingResult,
    GenerateOptions,
    Message,
    Provider,
    ProviderError,
    ProviderHealth,
    ProviderTimeoutError,
    ProviderUnavailableError,
    StructuredOutputValidationError,
)
from .mock_provider import MockProvider
from .ollama_adapter import OllamaProvider


def build_provider(settings: EngineSettings) -> Provider | None:
    """Instantiates the configured provider without silent fallback (D-17)."""
    if not settings.ai_engine_enabled:
        return None
    if settings.ai_provider == "mock":
        return MockProvider()
    if settings.ai_provider == "ollama":
        return OllamaProvider(settings)
    raise ValueError(f"Unsupported AI_PROVIDER: {settings.ai_provider!r}")


__all__ = [
    "EmbeddingResult",
    "GenerateOptions",
    "Message",
    "MockProvider",
    "OllamaProvider",
    "Provider",
    "ProviderError",
    "ProviderHealth",
    "ProviderTimeoutError",
    "ProviderUnavailableError",
    "StructuredOutputValidationError",
    "build_provider",
]

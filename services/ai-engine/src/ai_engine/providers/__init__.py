from ..config import EngineSettings
from .anthropic_adapter import AnthropicProvider
from .base import (
    ClassificationResult,
    EmbeddingResult,
    GenerateOptions,
    Message,
    ModelCapability,
    ModelDescriptor,
    Provider,
    ProviderAuthenticationError,
    ProviderConfigurationError,
    ProviderError,
    ProviderHealth,
    ProviderLocality,
    ProviderRateLimitError,
    ProviderTimeoutError,
    ProviderUnavailableError,
    RerankCandidateResult,
    RerankResult,
    StructuredOutputValidationError,
    UnsupportedCapabilityError,
    parse_retry_after_header,
)
from .gemini_adapter import GeminiProvider
from .mock_provider import MockProvider
from .ollama_adapter import OllamaProvider
from .openai_adapter import OpenAIProvider
from .openrouter_adapter import OpenRouterProvider
from .registry import ProviderRegistry, build_provider_registry


def build_provider(settings: EngineSettings) -> Provider | None:
    """Backward-compatible helper returning the primary configured Provider (D-17)."""
    registry = build_provider_registry(settings)
    return registry.primary if registry is not None else None


__all__ = [
    "AnthropicProvider",
    "ClassificationResult",
    "EmbeddingResult",
    "GeminiProvider",
    "GenerateOptions",
    "Message",
    "MockProvider",
    "ModelCapability",
    "ModelDescriptor",
    "OllamaProvider",
    "OpenAIProvider",
    "OpenRouterProvider",
    "Provider",
    "ProviderAuthenticationError",
    "ProviderConfigurationError",
    "ProviderError",
    "ProviderHealth",
    "ProviderLocality",
    "ProviderRateLimitError",
    "ProviderRegistry",
    "ProviderTimeoutError",
    "ProviderUnavailableError",
    "RerankCandidateResult",
    "RerankResult",
    "StructuredOutputValidationError",
    "UnsupportedCapabilityError",
    "build_provider",
    "build_provider_registry",
    "parse_retry_after_header",
]

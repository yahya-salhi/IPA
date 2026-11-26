from typing import Any

from ..config import EngineSettings
from .anthropic_adapter import AnthropicProvider
from .base import (
    ModelCapability,
    Provider,
    ProviderLocality,
    UnsupportedCapabilityError,
)
from .gemini_adapter import GeminiProvider
from .mock_provider import MockProvider
from .ollama_adapter import OllamaProvider
from .openai_adapter import OpenAIProvider
from .openrouter_adapter import OpenRouterProvider


class ProviderRegistry:
    """Capability-based provider/model resolver (Spec4 §11.2–§11.3).

    Allows independent provider & model selection per capability (text generation,
    structured generation, embeddings, classification, optional reranking) while
    strictly rejecting unsupported operations without silent model substitution
    or silent fallback to MockProvider.
    """

    def __init__(
        self,
        *,
        primary: Provider,
        bindings: dict[ModelCapability, Provider],
    ) -> None:
        self._primary = primary
        self._bindings: dict[ModelCapability, Provider] = dict(bindings)

    @classmethod
    def from_single_provider(cls, provider: Provider) -> "ProviderRegistry":
        bindings = {cap: provider for cap in provider.capabilities}
        return cls(primary=provider, bindings=bindings)

    @property
    def primary(self) -> Provider:
        return self._primary

    def get(self, capability: ModelCapability) -> Provider | None:
        provider = self._bindings.get(capability)
        if provider is None or not provider.supports(capability):
            return None
        return provider

    def require(self, capability: ModelCapability) -> Provider:
        provider = self._bindings.get(capability)
        if provider is None:
            raise UnsupportedCapabilityError(
                provider=self._primary.provider_name,
                model=self._primary.model_name,
                capability=capability,
            )
        if not provider.supports(capability):
            raise UnsupportedCapabilityError(
                provider=provider.provider_name,
                model=provider.model_name,
                capability=capability,
            )
        return provider

    def bound_providers(self) -> list[tuple[Provider, list[ModelCapability]]]:
        """Returns each distinct bound provider instance paired with its bound capabilities."""
        grouped: dict[int, tuple[Provider, list[ModelCapability]]] = {
            id(self._primary): (self._primary, [])
        }
        for capability in sorted(self._bindings, key=lambda c: c.value):
            provider = self._bindings[capability]
            key = id(provider)
            if key not in grouped:
                grouped[key] = (provider, [capability])
            else:
                grouped[key][1].append(capability)
        return list(grouped.values())

    def describe_capabilities(self) -> dict[str, dict[str, Any]]:
        """Non-secret routing summary safe for /health and diagnostic telemetry."""
        summary: dict[str, dict[str, Any]] = {}
        for capability in sorted(self._bindings, key=lambda c: c.value):
            provider = self._bindings[capability]
            model_id = (
                provider.embedding_model_name
                if capability == ModelCapability.EMBEDDINGS and provider.embedding_model_name
                else provider.model_name
            )
            entry: dict[str, Any] = {
                "provider": provider.provider_name,
                "model": model_id,
                "locality": provider.locality.value,
                "is_mock": provider.is_mock,
            }
            if isinstance(provider, OpenRouterProvider):
                is_embed = capability == ModelCapability.EMBEDDINGS
                configured = (
                    provider.configured_embedding_model_name
                    if is_embed
                    else provider.configured_model_name
                )
                entry["model"] = configured
                entry["gateway"] = True
                entry["configured_model"] = configured
                entry["last_served_model"] = (
                    provider.last_served_embedding_model
                    if is_embed
                    else provider.last_served_model
                )
                entry["allow_fallbacks"] = False if is_embed else provider.allow_fallbacks
                entry["data_collection"] = provider.data_collection
            summary[capability.value] = entry
        return summary


def _instantiate_adapter(
    settings: EngineSettings,
    *,
    provider_name: str,
    model_id: str | None,
    embedding_model_id: str | None,
    capabilities: frozenset[ModelCapability] | None = None,
) -> Provider:
    if provider_name == "mock":
        return MockProvider(
            model_id=model_id or "mock-deterministic-v1",
            embedding_model_id=embedding_model_id or "mock-feature-hash-128-v1",
            capabilities=capabilities,
        )
    if provider_name == "ollama":
        return OllamaProvider(
            settings,
            model_override=model_id or "",
            embedding_model_override=embedding_model_id or "",
            declared_capabilities=capabilities,
        )
    if provider_name == "openai":
        return OpenAIProvider(
            api_key=settings.openai_api_key,
            base_url=settings.openai_base_url,
            model=model_id,
            embedding_model=embedding_model_id,
            timeout_seconds=settings.provider_timeout_seconds,
            health_timeout_seconds=settings.provider_health_timeout_seconds,
            provider_id="openai",
            locality=ProviderLocality.CLOUD,
            declared_capabilities=capabilities,
        )
    if provider_name == "gemini":
        return GeminiProvider(
            api_key=settings.gemini_api_key,
            base_url=settings.gemini_base_url,
            model=model_id,
            embedding_model=embedding_model_id,
            timeout_seconds=settings.provider_timeout_seconds,
            health_timeout_seconds=settings.provider_health_timeout_seconds,
            declared_capabilities=capabilities,
        )
    if provider_name == "anthropic":
        assert model_id is not None
        return AnthropicProvider(
            api_key=settings.anthropic_api_key,
            base_url=settings.anthropic_base_url,
            model=model_id,
            timeout_seconds=settings.provider_timeout_seconds,
            health_timeout_seconds=settings.provider_health_timeout_seconds,
        )
    if provider_name == "openrouter":
        resolved_caps = capabilities
        if resolved_caps is None:
            raw_openrouter_caps = settings.parse_openrouter_capabilities()
            if raw_openrouter_caps is not None:
                parsed_caps = {ModelCapability(cap) for cap in raw_openrouter_caps}
                if not embedding_model_id:
                    parsed_caps.discard(ModelCapability.EMBEDDINGS)
                if not model_id:
                    parsed_caps.discard(ModelCapability.TEXT_GENERATION)
                    parsed_caps.discard(ModelCapability.STRUCTURED_GENERATION)
                    parsed_caps.discard(ModelCapability.CLASSIFICATION)
                resolved_caps = frozenset(parsed_caps)
        return OpenRouterProvider(
            api_key=settings.openrouter_api_key,
            base_url=settings.openrouter_base_url,
            model=model_id,
            embedding_model=embedding_model_id,
            declared_capabilities=resolved_caps,
            allow_fallbacks=settings.openrouter_allow_fallbacks,
            data_collection=settings.openrouter_data_collection,
            http_referer=settings.openrouter_http_referer,
            app_title=settings.openrouter_app_title,
            timeout_seconds=settings.provider_timeout_seconds,
            health_timeout_seconds=settings.provider_health_timeout_seconds,
        )
    if provider_name == "vllm":
        assert settings.vllm_base_url is not None
        return OpenAIProvider(
            api_key=settings.vllm_api_key,
            base_url=settings.vllm_base_url,
            model=model_id,
            embedding_model=embedding_model_id,
            timeout_seconds=settings.provider_timeout_seconds,
            health_timeout_seconds=settings.provider_health_timeout_seconds,
            provider_id="vllm",
            locality=ProviderLocality.LOCAL,
            declared_capabilities=capabilities,
        )
    raise ValueError(f"Unsupported AI provider: {provider_name!r}")


def build_provider_registry(settings: EngineSettings) -> ProviderRegistry | None:
    """Builds the capability-keyed ProviderRegistry from validated EngineSettings."""
    if not settings.ai_engine_enabled:
        return None
    assert settings.ai_provider is not None

    cache: dict[tuple[str, str, str], Provider] = {}

    def get_or_build(
        provider_name: str,
        model_id: str | None,
        embedding_model_id: str | None,
    ) -> Provider:
        key = (provider_name, model_id or "", embedding_model_id or "")
        existing = cache.get(key)
        if existing is not None:
            return existing
        created = _instantiate_adapter(
            settings,
            provider_name=provider_name,
            model_id=model_id,
            embedding_model_id=embedding_model_id,
        )
        cache[key] = created
        return created

    bindings: dict[ModelCapability, Provider] = {}

    openrouter_caps = settings.parse_openrouter_capabilities()

    def is_capability_enabled(provider_name: str, capability_key: str) -> bool:
        if provider_name == "openrouter" and openrouter_caps is not None:
            return capability_key in openrouter_caps
        return True

    if settings.ai_embedding_provider is not None:
        embed_provider_name: str | None = settings.ai_embedding_provider
    elif settings.ai_provider == "anthropic":
        embed_provider_name = None
    elif settings.ai_provider == "openrouter":
        has_openrouter_embed = bool(settings.resolve_embedding_model("openrouter"))
        openrouter_allows_embed = openrouter_caps is None or "embeddings" in openrouter_caps
        embed_provider_name = (
            "openrouter" if has_openrouter_embed and openrouter_allows_embed else None
        )
    else:
        embed_provider_name = settings.ai_provider

    text_provider: Provider | None = None
    text_provider_name = settings.resolve_capability_provider(settings.ai_text_provider)
    text_model = settings.resolve_generation_model(text_provider_name, settings.ai_text_model)
    default_embed_for_text = (
        settings.resolve_embedding_model(text_provider_name)
        if embed_provider_name == text_provider_name
        else None
    )
    if is_capability_enabled(text_provider_name, "text_generation"):
        text_provider = get_or_build(text_provider_name, text_model, default_embed_for_text)
        if text_provider.supports(ModelCapability.TEXT_GENERATION):
            bindings[ModelCapability.TEXT_GENERATION] = text_provider

    structured_provider_name = settings.resolve_capability_provider(settings.ai_structured_provider)
    if is_capability_enabled(structured_provider_name, "structured_generation"):
        structured_model = settings.resolve_generation_model(
            structured_provider_name, settings.ai_structured_model
        )
        structured_embed = (
            default_embed_for_text
            if structured_provider_name == text_provider_name and structured_model == text_model
            else None
        )
        structured_provider = get_or_build(
            structured_provider_name, structured_model, structured_embed
        )
        if structured_provider.supports(ModelCapability.STRUCTURED_GENERATION):
            bindings[ModelCapability.STRUCTURED_GENERATION] = structured_provider

    cls_provider_name = settings.resolve_capability_provider(settings.ai_classification_provider)
    if is_capability_enabled(cls_provider_name, "classification"):
        cls_model = settings.resolve_generation_model(
            cls_provider_name, settings.ai_classification_model
        )
        cls_embed = (
            default_embed_for_text
            if cls_provider_name == text_provider_name and cls_model == text_model
            else None
        )
        cls_provider = get_or_build(cls_provider_name, cls_model, cls_embed)
        if cls_provider.supports(ModelCapability.CLASSIFICATION):
            bindings[ModelCapability.CLASSIFICATION] = cls_provider

    if embed_provider_name is not None:
        embed_model = settings.resolve_embedding_model(embed_provider_name)
        gen_model_for_embed = (
            text_model
            if text_provider is not None
            and embed_provider_name == text_provider_name
            and embed_model == default_embed_for_text
            else None
        )
        embed_provider = get_or_build(embed_provider_name, gen_model_for_embed, embed_model)
        if embed_provider.supports(ModelCapability.EMBEDDINGS):
            bindings[ModelCapability.EMBEDDINGS] = embed_provider

    if settings.ai_rerank_provider == "mock" or (
        settings.ai_rerank_provider is None and settings.ai_provider == "mock"
    ):
        rerank_provider = get_or_build(
            "mock", settings.ai_rerank_model or text_model, default_embed_for_text
        )
        if rerank_provider.supports(ModelCapability.RERANKING):
            bindings[ModelCapability.RERANKING] = rerank_provider

    primary = (
        bindings.get(ModelCapability.STRUCTURED_GENERATION)
        or bindings.get(ModelCapability.TEXT_GENERATION)
        or bindings.get(ModelCapability.EMBEDDINGS)
        or text_provider
    )
    if primary is None:
        raise ValueError("No enabled AI capability provider could be constructed from configuration.")
    return ProviderRegistry(primary=primary, bindings=bindings)

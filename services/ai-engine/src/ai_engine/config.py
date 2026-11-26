from typing import Literal
from urllib.parse import urlparse

from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

SUPPORTED_PROVIDERS: frozenset[str] = frozenset(
    {"mock", "ollama", "openai", "gemini", "anthropic", "vllm"}
)
CLOUD_PROVIDERS: frozenset[str] = frozenset({"openai", "gemini", "anthropic"})
DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1"
DEFAULT_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta"
DEFAULT_ANTHROPIC_BASE_URL = "https://api.anthropic.com/v1"


def _validate_http_url(value: str | None, env_name: str) -> str:
    clean = (value or "").strip()
    if not clean:
        raise ValueError(f"{env_name} is required.")
    parsed = urlparse(clean)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError(f"{env_name} must be a valid http(s) URL.")
    return clean.rstrip("/")


class EngineSettings(BaseSettings):
    """Fail-fast multi-provider AI engine configuration (Spec4 §11.2, D-17, code-standards §14).

    Model IDs have zero defaults in code: they are configured solely via deployment
    environment variables. Cloud providers remain disabled by default unless
    AI_ALLOW_CLOUD_PROVIDERS=true is explicitly enabled by institutional policy.
    Cloud API keys use SecretStr so they are never leaked in repr(), logs, or health responses.
    """

    model_config = SettingsConfigDict(
        env_file=None,
        extra="ignore",
        populate_by_name=True,
    )

    ai_engine_enabled: bool = Field(default=True, alias="AI_ENGINE_ENABLED")
    # Fail-closed default: production forbids MockProvider unless explicitly set to development/test.
    ai_environment: Literal["development", "test", "production"] = Field(
        default="production",
        alias="AI_ENVIRONMENT",
    )
    # Spec4 §11.2: cloud providers stay disabled by default until explicit institutional opt-in.
    ai_allow_cloud_providers: bool = Field(default=False, alias="AI_ALLOW_CLOUD_PROVIDERS")

    # Default provider + optional independent per-capability overrides.
    ai_provider: str | None = Field(default=None, alias="AI_PROVIDER")
    ai_text_provider: str | None = Field(default=None, alias="AI_TEXT_PROVIDER")
    ai_text_model: str | None = Field(default=None, alias="AI_TEXT_MODEL")
    ai_structured_provider: str | None = Field(default=None, alias="AI_STRUCTURED_PROVIDER")
    ai_structured_model: str | None = Field(default=None, alias="AI_STRUCTURED_MODEL")
    ai_embedding_provider: str | None = Field(default=None, alias="AI_EMBEDDING_PROVIDER")
    ai_embedding_model: str | None = Field(default=None, alias="AI_EMBEDDING_MODEL")
    ai_classification_provider: str | None = Field(default=None, alias="AI_CLASSIFICATION_PROVIDER")
    ai_classification_model: str | None = Field(default=None, alias="AI_CLASSIFICATION_MODEL")
    ai_rerank_provider: str | None = Field(default=None, alias="AI_RERANK_PROVIDER")
    ai_rerank_model: str | None = Field(default=None, alias="AI_RERANK_MODEL")

    # Local Ollama runtime (supports open-weight models such as Qwen, Gemma, Llama, Mistral).
    ollama_base_url: str | None = Field(default=None, alias="OLLAMA_BASE_URL")
    ollama_model: str | None = Field(default=None, alias="OLLAMA_MODEL")
    embedding_model: str | None = Field(default=None, alias="EMBEDDING_MODEL")

    # Future self-hosted OpenAI-compatible runtime (vLLM).
    vllm_base_url: str | None = Field(default=None, alias="VLLM_BASE_URL")
    vllm_api_key: SecretStr | None = Field(default=None, alias="VLLM_API_KEY")
    vllm_model: str | None = Field(default=None, alias="VLLM_MODEL")
    vllm_embedding_model: str | None = Field(default=None, alias="VLLM_EMBEDDING_MODEL")

    # Cloud provider credentials & model selections (server-side only; zero hardcoded model names).
    openai_api_key: SecretStr | None = Field(default=None, alias="OPENAI_API_KEY")
    openai_base_url: str = Field(default=DEFAULT_OPENAI_BASE_URL, alias="OPENAI_BASE_URL")
    openai_model: str | None = Field(default=None, alias="OPENAI_MODEL")
    openai_embedding_model: str | None = Field(default=None, alias="OPENAI_EMBEDDING_MODEL")

    gemini_api_key: SecretStr | None = Field(default=None, alias="GEMINI_API_KEY")
    gemini_base_url: str = Field(default=DEFAULT_GEMINI_BASE_URL, alias="GEMINI_BASE_URL")
    gemini_model: str | None = Field(default=None, alias="GEMINI_MODEL")
    gemini_embedding_model: str | None = Field(default=None, alias="GEMINI_EMBEDDING_MODEL")

    anthropic_api_key: SecretStr | None = Field(default=None, alias="ANTHROPIC_API_KEY")
    anthropic_base_url: str = Field(default=DEFAULT_ANTHROPIC_BASE_URL, alias="ANTHROPIC_BASE_URL")
    anthropic_model: str | None = Field(default=None, alias="ANTHROPIC_MODEL")

    provider_timeout_seconds: float = Field(
        default=60.0,
        gt=0,
        alias="AI_PROVIDER_TIMEOUT_SECONDS",
    )
    provider_health_timeout_seconds: float = Field(
        default=5.0,
        gt=0,
        alias="AI_PROVIDER_HEALTH_TIMEOUT_SECONDS",
    )

    def resolve_capability_provider(self, capability_provider: str | None) -> str:
        raw = (capability_provider or self.ai_provider or "").strip().lower()
        return raw

    def resolve_generation_model(self, provider: str, override: str | None = None) -> str | None:
        if override and override.strip():
            return override.strip()
        if provider == "ollama":
            return (self.ollama_model or "").strip() or None
        if provider == "openai":
            return (self.openai_model or "").strip() or None
        if provider == "gemini":
            return (self.gemini_model or "").strip() or None
        if provider == "anthropic":
            return (self.anthropic_model or "").strip() or None
        if provider == "vllm":
            return (self.vllm_model or "").strip() or None
        return None

    def resolve_embedding_model(self, provider: str) -> str | None:
        if self.ai_embedding_model and self.ai_embedding_model.strip():
            return self.ai_embedding_model.strip()
        if provider == "ollama":
            return (self.embedding_model or "").strip() or None
        if provider == "openai":
            return (self.openai_embedding_model or self.embedding_model or "").strip() or None
        if provider == "gemini":
            return (self.gemini_embedding_model or self.embedding_model or "").strip() or None
        if provider == "vllm":
            return (self.vllm_embedding_model or self.embedding_model or "").strip() or None
        return None

    @model_validator(mode="after")
    def validate_provider_configuration(self) -> "EngineSettings":
        # When the engine kill switch is off, /parse must still boot with zero provider config.
        if not self.ai_engine_enabled:
            return self

        raw_default = (self.ai_provider or "").strip().lower()
        if raw_default not in SUPPORTED_PROVIDERS:
            supported_list = ", ".join(sorted(SUPPORTED_PROVIDERS))
            raise ValueError(
                f"AI_PROVIDER must be explicitly set to one of ({supported_list}) when AI_ENGINE_ENABLED=true."
            )
        self.ai_provider = raw_default

        # Normalize optional capability provider overrides.
        cap_provider_fields = (
            ("ai_text_provider", "AI_TEXT_PROVIDER"),
            ("ai_structured_provider", "AI_STRUCTURED_PROVIDER"),
            ("ai_embedding_provider", "AI_EMBEDDING_PROVIDER"),
            ("ai_classification_provider", "AI_CLASSIFICATION_PROVIDER"),
            ("ai_rerank_provider", "AI_RERANK_PROVIDER"),
        )
        for attr, env_name in cap_provider_fields:
            raw_val = getattr(self, attr)
            if raw_val is not None and raw_val.strip():
                norm = raw_val.strip().lower()
                if norm not in SUPPORTED_PROVIDERS:
                    raise ValueError(
                        f"{env_name} must be one of ({', '.join(sorted(SUPPORTED_PROVIDERS))})."
                    )
                setattr(self, attr, norm)
            else:
                setattr(self, attr, None)

        # Explicit capability incompatibility check at startup.
        if self.ai_embedding_provider == "anthropic":
            raise ValueError(
                "AI_EMBEDDING_PROVIDER=anthropic is unsupported: Anthropic Claude does not provide an embeddings API. "
                "Configure a dedicated embedding provider (e.g. ollama, openai, or gemini)."
            )
        if self.ai_rerank_provider is not None and self.ai_rerank_provider != "mock":
            raise ValueError(
                f"AI_RERANK_PROVIDER={self.ai_rerank_provider} does not currently declare native reranking support."
            )

        referenced: set[str] = {self.ai_provider}
        for attr, _ in cap_provider_fields:
            val = getattr(self, attr)
            if val:
                referenced.add(val)

        # Enforce mock isolation & explicit cloud policy gate across all referenced providers.
        if "mock" in referenced and self.ai_environment == "production":
            raise ValueError(
                "AI_PROVIDER=mock is forbidden when AI_ENVIRONMENT=production. "
                "Configure a real local or approved cloud provider for production."
            )
        for prov in sorted(referenced):
            if prov in CLOUD_PROVIDERS and not self.ai_allow_cloud_providers:
                raise ValueError(
                    f"Cloud provider '{prov}' is disabled by default (Spec4 §11.2). "
                    "Set AI_ALLOW_CLOUD_PROVIDERS=true only after explicit institutional privacy approval."
                )

        # Validate each referenced provider's endpoints, credentials, and required models.
        gen_providers = {
            self.resolve_capability_provider(self.ai_text_provider),
            self.resolve_capability_provider(self.ai_structured_provider),
            self.resolve_capability_provider(self.ai_classification_provider),
        }
        embed_provider = (
            self.ai_embedding_provider
            if self.ai_embedding_provider is not None
            else (None if self.ai_provider == "anthropic" else self.ai_provider)
        )

        if "ollama" in referenced:
            self.ollama_base_url = _validate_http_url(self.ollama_base_url, "OLLAMA_BASE_URL")
            if (
                "ollama" in gen_providers
                and not self.resolve_generation_model("ollama", self.ai_text_model)
                and not self.resolve_generation_model("ollama", self.ai_structured_model)
            ):
                raise ValueError(
                    "OLLAMA_MODEL is required when Ollama is configured for generation (no default in code)."
                )
            if embed_provider == "ollama" and not self.resolve_embedding_model("ollama"):
                raise ValueError(
                    "EMBEDDING_MODEL is required when Ollama is configured for embeddings (no default in code)."
                )

        if "openai" in referenced:
            self.openai_base_url = _validate_http_url(self.openai_base_url, "OPENAI_BASE_URL")
            if self.openai_api_key is None or not self.openai_api_key.get_secret_value().strip():
                raise ValueError("OPENAI_API_KEY is required when OpenAI is configured.")
            if "openai" in gen_providers and not self.resolve_generation_model("openai", self.ai_text_model) and not self.resolve_generation_model("openai", self.ai_structured_model):
                raise ValueError(
                    "OPENAI_MODEL (or capability-specific model) is required when OpenAI is configured for generation."
                )
            if embed_provider == "openai" and not self.resolve_embedding_model("openai"):
                raise ValueError(
                    "OPENAI_EMBEDDING_MODEL (or AI_EMBEDDING_MODEL) is required when OpenAI is configured for embeddings."
                )

        if "gemini" in referenced:
            self.gemini_base_url = _validate_http_url(self.gemini_base_url, "GEMINI_BASE_URL")
            if self.gemini_api_key is None or not self.gemini_api_key.get_secret_value().strip():
                raise ValueError("GEMINI_API_KEY is required when Gemini is configured.")
            if "gemini" in gen_providers and not self.resolve_generation_model("gemini", self.ai_text_model) and not self.resolve_generation_model("gemini", self.ai_structured_model):
                raise ValueError(
                    "GEMINI_MODEL (or capability-specific model) is required when Gemini is configured for generation."
                )
            if embed_provider == "gemini" and not self.resolve_embedding_model("gemini"):
                raise ValueError(
                    "GEMINI_EMBEDDING_MODEL (or AI_EMBEDDING_MODEL) is required when Gemini is configured for embeddings."
                )

        if "anthropic" in referenced:
            self.anthropic_base_url = _validate_http_url(
                self.anthropic_base_url, "ANTHROPIC_BASE_URL"
            )
            if (
                self.anthropic_api_key is None
                or not self.anthropic_api_key.get_secret_value().strip()
            ):
                raise ValueError("ANTHROPIC_API_KEY is required when Anthropic is configured.")
            if not self.resolve_generation_model("anthropic", self.ai_text_model) and not self.resolve_generation_model("anthropic", self.ai_structured_model):
                raise ValueError(
                    "ANTHROPIC_MODEL (or capability-specific model) is required when Anthropic is configured."
                )

        if "vllm" in referenced:
            self.vllm_base_url = _validate_http_url(self.vllm_base_url, "VLLM_BASE_URL")
            if "vllm" in gen_providers and not self.resolve_generation_model("vllm", self.ai_text_model) and not self.resolve_generation_model("vllm", self.ai_structured_model):
                raise ValueError("VLLM_MODEL is required when vLLM is configured for generation.")
            if embed_provider == "vllm" and not self.resolve_embedding_model("vllm"):
                raise ValueError(
                    "VLLM_EMBEDDING_MODEL (or AI_EMBEDDING_MODEL) is required when vLLM is configured for embeddings."
                )

        return self

from typing import Literal
from urllib.parse import urlparse

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class EngineSettings(BaseSettings):
    """Fail-fast AI engine configuration (spec4 D-17, code-standards §14).

    Model IDs have zero defaults in code: they are configured solely via
    deployment environment variables after the Ticket 02 hardware gate.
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
    ai_provider: str | None = Field(default=None, alias="AI_PROVIDER")
    ollama_base_url: str | None = Field(default=None, alias="OLLAMA_BASE_URL")
    ollama_model: str | None = Field(default=None, alias="OLLAMA_MODEL")
    embedding_model: str | None = Field(default=None, alias="EMBEDDING_MODEL")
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

    @model_validator(mode="after")
    def validate_provider_configuration(self) -> "EngineSettings":
        # When the engine kill switch is off, /parse must still boot with zero provider config.
        if not self.ai_engine_enabled:
            return self

        raw_provider = (self.ai_provider or "").strip().lower()
        if raw_provider not in ("mock", "ollama"):
            raise ValueError(
                "AI_PROVIDER must be explicitly set to 'mock' or 'ollama' when AI_ENGINE_ENABLED=true."
            )
        self.ai_provider = raw_provider

        if raw_provider == "mock":
            if self.ai_environment == "production":
                raise ValueError(
                    "AI_PROVIDER=mock is forbidden when AI_ENVIRONMENT=production. "
                    "Configure AI_PROVIDER=ollama with benchmarked model IDs for production."
                )
            return self

        # raw_provider == "ollama" — fail fast on any missing/blank setting or malformed URL.
        base_url = (self.ollama_base_url or "").strip()
        if not base_url:
            raise ValueError("OLLAMA_BASE_URL is required when AI_PROVIDER=ollama.")
        parsed = urlparse(base_url)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            raise ValueError("OLLAMA_BASE_URL must be a valid http(s) URL.")
        self.ollama_base_url = base_url.rstrip("/")

        model = (self.ollama_model or "").strip()
        if not model:
            raise ValueError("OLLAMA_MODEL is required when AI_PROVIDER=ollama (no default in code).")
        self.ollama_model = model

        embed_model = (self.embedding_model or "").strip()
        if not embed_model:
            raise ValueError(
                "EMBEDDING_MODEL is required when AI_PROVIDER=ollama (no default in code)."
            )
        self.embedding_model = embed_model
        return self

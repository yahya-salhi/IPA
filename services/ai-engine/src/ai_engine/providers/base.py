from enum import StrEnum
from typing import Any, Literal, Protocol, TypeVar

from pydantic import BaseModel, ConfigDict, Field

ModelT = TypeVar("ModelT", bound=BaseModel)


class ModelCapability(StrEnum):
    """Explicit capability taxonomy for independent per-task model selection."""

    TEXT_GENERATION = "text_generation"
    STRUCTURED_GENERATION = "structured_generation"
    EMBEDDINGS = "embeddings"
    CLASSIFICATION = "classification"
    RERANKING = "reranking"


class ProviderLocality(StrEnum):
    """Deployment locality classification (Spec4 §11.1–§11.2)."""

    LOCAL = "local"
    CLOUD = "cloud"
    MOCK = "mock"


class ModelDescriptor(BaseModel):
    """Authoritative identity and declared capability profile of a configured model."""

    model_config = ConfigDict(extra="forbid")

    provider: str = Field(min_length=1)
    model: str = Field(min_length=1)
    locality: ProviderLocality
    capabilities: frozenset[ModelCapability]
    is_mock: bool
    model_digest: str | None = None
    license_note: str | None = None


class Message(BaseModel):
    model_config = ConfigDict(extra="forbid")

    role: Literal["system", "user", "assistant"]
    content: str


class GenerateOptions(BaseModel):
    model_config = ConfigDict(extra="forbid")

    temperature: float = 0.0
    max_tokens: int | None = None
    mock_scenario: str | None = None
    context_hints: dict[str, Any] = Field(default_factory=dict)


class ProviderHealth(BaseModel):
    model_config = ConfigDict(extra="forbid")

    healthy: bool
    provider: str
    model: str
    is_mock: bool
    locality: ProviderLocality = ProviderLocality.LOCAL
    capabilities: list[ModelCapability] = Field(default_factory=list)
    runtime_version: str | None = None
    detail: str | None = None


class EmbeddingResult(BaseModel):
    """Embeddings paired with their authoritative 5-tuple identity (Spec4 Decision E)."""

    model_config = ConfigDict(extra="forbid")

    provider: str = Field(min_length=1)
    model: str = Field(min_length=1)
    model_digest: str | None = None
    dimensions: int = Field(gt=0)
    is_mock: bool
    vectors: list[list[float]]


class ClassificationResult(BaseModel):
    """Typed result for bounded label classification."""

    model_config = ConfigDict(extra="forbid")

    label: str = Field(min_length=1)
    rationale: str | None = None
    provider: str = Field(min_length=1)
    model: str = Field(min_length=1)
    is_mock: bool


class RerankCandidateResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    index: int = Field(ge=0)
    score: float


class RerankResult(BaseModel):
    """Typed result for optional neural reranking when supported by a provider."""

    model_config = ConfigDict(extra="forbid")

    results: list[RerankCandidateResult]
    provider: str = Field(min_length=1)
    model: str = Field(min_length=1)
    is_mock: bool


class ProviderError(RuntimeError):
    """Base typed error for provider invocation failures."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.public_message = message


class ProviderConfigurationError(ProviderError):
    """Raised when provider settings, credentials, or policy gates are invalid."""

    def __init__(self, message: str) -> None:
        super().__init__("AI_PROVIDER_MISCONFIGURED", message)


class ProviderAuthenticationError(ProviderError):
    """Raised when a provider rejects credentials (HTTP 401/403). Never leaks secret values."""

    def __init__(
        self,
        message: str = "L'authentification auprès du fournisseur IA a échoué.",
    ) -> None:
        super().__init__("AI_PROVIDER_AUTH_FAILED", message)


class UnsupportedCapabilityError(ProviderError):
    """Raised when a provider or model does not support the requested capability."""

    def __init__(self, *, provider: str, model: str, capability: ModelCapability) -> None:
        super().__init__(
            "UNSUPPORTED_CAPABILITY",
            f"Le fournisseur '{provider}' (modèle '{model}') ne prend pas en charge la capacité '{capability.value}'.",
        )
        self.provider = provider
        self.model = model
        self.capability = capability


class ProviderUnavailableError(ProviderError):
    """Raised when the configured inference runtime is unreachable or unhealthy."""

    def __init__(self, message: str = "Le fournisseur d'inférence est indisponible.") -> None:
        super().__init__("AI_PROVIDER_UNAVAILABLE", message)


class ProviderTimeoutError(ProviderError):
    """Raised when a provider request exceeds its configured timeout."""

    def __init__(self, message: str = "Le délai d'attente du modèle a été dépassé.") -> None:
        super().__init__("AI_PROVIDER_TIMEOUT", message)


class StructuredOutputValidationError(ProviderError):
    """Raised when model output fails strict Pydantic schema/serialization validation."""

    def __init__(self, *, raw_output: str, validation_error: str) -> None:
        super().__init__(
            "SCHEMA_VALIDATION_FAILED",
            "La sortie structurée du modèle ne respecte pas le contrat attendu.",
        )
        self.raw_output = raw_output
        self.validation_error = validation_error


class Provider(Protocol):
    """Provider abstraction (Spec4 §11.2). Workflow logic must never bypass this protocol.

    Separates provider identity, model identity, declared capabilities, text generation,
    structured generation, embeddings, classification, optional reranking, and health checks.
    """

    @property
    def provider_name(self) -> str: ...

    @property
    def model_name(self) -> str: ...

    @property
    def embedding_model_name(self) -> str: ...

    @property
    def is_mock(self) -> bool: ...

    @property
    def locality(self) -> ProviderLocality: ...

    @property
    def capabilities(self) -> frozenset[ModelCapability]: ...

    @property
    def descriptor(self) -> ModelDescriptor: ...

    def supports(self, capability: ModelCapability) -> bool: ...

    async def generate_text(
        self,
        system: str,
        messages: list[Message],
        options: GenerateOptions | None = None,
    ) -> str: ...

    async def generate_structured(
        self,
        output_model: type[ModelT],
        system: str,
        messages: list[Message],
        options: GenerateOptions | None = None,
    ) -> ModelT: ...

    async def embed_documents(self, texts: list[str]) -> list[list[float]]: ...

    async def embed_with_metadata(self, texts: list[str]) -> EmbeddingResult: ...

    async def classify(
        self,
        text: str,
        labels: list[str],
        *,
        system: str | None = None,
    ) -> ClassificationResult: ...

    async def rerank(
        self,
        query: str,
        documents: list[str],
        *,
        top_n: int | None = None,
    ) -> RerankResult: ...

    async def health_check(self) -> ProviderHealth: ...

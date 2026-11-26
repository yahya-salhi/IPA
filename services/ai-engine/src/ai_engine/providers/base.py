from typing import Any, Literal, Protocol, TypeVar

from pydantic import BaseModel, ConfigDict, Field

ModelT = TypeVar("ModelT", bound=BaseModel)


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


class ProviderError(RuntimeError):
    """Base typed error for provider invocation failures."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.public_message = message


class ProviderUnavailableError(ProviderError):
    """Raised when the configured inference runtime is unreachable or unhealthy."""

    def __init__(self, message: str = "Le fournisseur d'inférence local est indisponible.") -> None:
        super().__init__("AI_PROVIDER_UNAVAILABLE", message)


class ProviderTimeoutError(ProviderError):
    """Raised when a provider request exceeds its configured timeout."""

    def __init__(self, message: str = "Le délai d'attente du modèle local a été dépassé.") -> None:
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
    """Provider abstraction (spec4 §11.2). Workflow logic must never bypass this protocol."""

    @property
    def provider_name(self) -> str: ...

    @property
    def model_name(self) -> str: ...

    @property
    def embedding_model_name(self) -> str: ...

    @property
    def is_mock(self) -> bool: ...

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

    async def health_check(self) -> ProviderHealth: ...

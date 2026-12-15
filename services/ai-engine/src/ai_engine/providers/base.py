import math
import re
from datetime import UTC, datetime
from enum import StrEnum
from typing import Any, Literal, Protocol, TypeVar

from pydantic import BaseModel, ConfigDict, Field

ModelT = TypeVar("ModelT", bound=BaseModel)

_DELAY_SECONDS_RE = re.compile(r"[0-9]+", re.ASCII)
_IMF_FIXDATE_RE = re.compile(
    r"(Mon|Tue|Wed|Thu|Fri|Sat|Sun), ([0-9]{2}) "
    r"(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) "
    r"([0-9]{4}) ([0-9]{2}):([0-9]{2}):([0-9]{2}) GMT",
    re.ASCII,
)
_RFC850_DATE_RE = re.compile(
    r"(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), "
    r"([0-9]{2})-(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-([0-9]{2}) "
    r"([0-9]{2}):([0-9]{2}):([0-9]{2}) GMT",
    re.ASCII,
)
_ASCTIME_DATE_RE = re.compile(
    r"(Mon|Tue|Wed|Thu|Fri|Sat|Sun) "
    r"(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) "
    r"( [0-9]|[0-9]{2}) ([0-9]{2}):([0-9]{2}):([0-9]{2}) ([0-9]{4})",
    re.ASCII,
)
_HTTP_MONTHS: dict[str, int] = {
    "Jan": 1,
    "Feb": 2,
    "Mar": 3,
    "Apr": 4,
    "May": 5,
    "Jun": 6,
    "Jul": 7,
    "Aug": 8,
    "Sep": 9,
    "Oct": 10,
    "Nov": 11,
    "Dec": 12,
}
_RFC850_WEEKDAYS: dict[str, int] = {
    "Monday": 0,
    "Tuesday": 1,
    "Wednesday": 2,
    "Thursday": 3,
    "Friday": 4,
    "Saturday": 5,
    "Sunday": 6,
}


def parse_retry_after_header(
    value: str | None,
    *,
    now: datetime | None = None,
) -> int | None:
    """Strictly parse an HTTP Retry-After header per RFC 9110 §10.2.3 & §5.6.7.

    - Trims HTTP OWS (SP and HTAB) only; rejects CR/LF/VT/FF/Unicode whitespace.
    - Accepts ASCII `1*DIGIT` delay-seconds, preserving `0` as distinct from `None`.
    - Accepts only the three RFC 9110 §5.6.7 HTTP-date productions (`IMF-fixdate`,
      `rfc850-date`, `asctime-date`), rejecting RFC 5322 email-date extensions.
    - Applies RFC 9110 §5.6.7 one-sided >50-year future pullback for `rfc850-date`
      two-digit years and validates RFC850 weekday consistency against the final
      resolved UTC calendar date.
    - Returns ceiling positive seconds (>= 1) for future HTTP-dates, `None` for
      equal/past/invalid HTTP-dates, and never returns a negative integer.
    """
    if value is None:
        return None
    trimmed = value.strip(" \t")
    if not trimmed:
        return None

    if _DELAY_SECONDS_RE.fullmatch(trimmed):
        return int(trimmed)

    if now is None:
        now_utc = datetime.now(UTC)
    elif now.tzinfo is None:
        now_utc = now.replace(tzinfo=UTC)
    else:
        now_utc = now.astimezone(UTC)

    target_utc: datetime | None = None

    imf_match = _IMF_FIXDATE_RE.fullmatch(trimmed)
    if imf_match is not None:
        _, day_s, month_s, year_s, hour_s, min_s, sec_s = imf_match.groups()
        try:
            target_utc = datetime(
                int(year_s),
                _HTTP_MONTHS[month_s],
                int(day_s),
                int(hour_s),
                int(min_s),
                int(sec_s),
                tzinfo=UTC,
            )
        except ValueError:
            return None
    else:
        rfc850_match = _RFC850_DATE_RE.fullmatch(trimmed)
        if rfc850_match is not None:
            weekday_s, day_s, month_s, yy_s, hour_s, min_s, sec_s = rfc850_match.groups()
            month = _HTTP_MONTHS[month_s]
            day = int(day_s)
            hour = int(hour_s)
            minute = int(min_s)
            second = int(sec_s)
            initial_year = (now_utc.year // 100) * 100 + int(yy_s)
            try:
                candidate_utc = datetime(
                    initial_year, month, day, hour, minute, second, tzinfo=UTC
                )
            except ValueError:
                return None

            candidate_tuple = (
                candidate_utc.year,
                candidate_utc.month,
                candidate_utc.day,
                candidate_utc.hour,
                candidate_utc.minute,
                candidate_utc.second,
                0,
            )
            cutoff_tuple = (
                now_utc.year + 50,
                now_utc.month,
                now_utc.day,
                now_utc.hour,
                now_utc.minute,
                now_utc.second,
                now_utc.microsecond,
            )
            if candidate_tuple > cutoff_tuple:
                try:
                    target_utc = datetime(
                        initial_year - 100, month, day, hour, minute, second, tzinfo=UTC
                    )
                except ValueError:
                    return None
            else:
                target_utc = candidate_utc

            if target_utc.weekday() != _RFC850_WEEKDAYS[weekday_s]:
                return None
        else:
            asctime_match = _ASCTIME_DATE_RE.fullmatch(trimmed)
            if asctime_match is None:
                return None
            _, month_s, day_s, hour_s, min_s, sec_s, year_s = asctime_match.groups()
            try:
                target_utc = datetime(
                    int(year_s),
                    _HTTP_MONTHS[month_s],
                    int(day_s.strip(" ")),
                    int(hour_s),
                    int(min_s),
                    int(sec_s),
                    tzinfo=UTC,
                )
            except ValueError:
                return None

    if target_utc <= now_utc:
        return None
    delta_seconds = (target_utc - now_utc).total_seconds()
    return max(1, math.ceil(delta_seconds))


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


class ProviderRateLimitError(ProviderUnavailableError):
    """Raised when a provider responds with HTTP 429 Too Many Requests."""

    def __init__(
        self,
        message: str = "Limite de débit du fournisseur IA atteinte ; nouvelle tentative ultérieure requise.",
        *,
        retry_after_seconds: int | None = None,
    ) -> None:
        super().__init__(message)
        self.code = "AI_PROVIDER_RATE_LIMITED"
        self.retry_after_seconds: int | None = retry_after_seconds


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

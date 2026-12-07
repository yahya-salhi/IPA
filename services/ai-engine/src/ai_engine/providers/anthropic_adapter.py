import json
from typing import Any, TypeVar

import httpx
from pydantic import BaseModel, ConfigDict, Field, SecretStr, ValidationError

from .base import (
    ClassificationResult,
    EmbeddingResult,
    GenerateOptions,
    Message,
    ModelCapability,
    ModelDescriptor,
    ProviderAuthenticationError,
    ProviderError,
    ProviderHealth,
    ProviderLocality,
    ProviderRateLimitError,
    ProviderTimeoutError,
    ProviderUnavailableError,
    RerankResult,
    StructuredOutputValidationError,
    UnsupportedCapabilityError,
    parse_retry_after_header,
)

ModelT = TypeVar("ModelT", bound=BaseModel)

ANTHROPIC_API_VERSION = "2023-06-01"
DEFAULT_ANTHROPIC_MAX_TOKENS = 2048
_STRUCTURED_TOOL_NAME = "emit_structured_output"


class _AnthropicClassificationEnvelope(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str = Field(min_length=1)
    rationale: str | None = None


class AnthropicProvider:
    """Native Anthropic Claude Messages API adapter via httpx.

    Uses Anthropic's native forced tool-use schema pattern for structured outputs.
    Explicitly declares ONLY text_generation, structured_generation, and classification:
    embeddings and reranking are rejected via UnsupportedCapabilityError rather than
    silently substituted.
    """

    def __init__(
        self,
        *,
        api_key: SecretStr | None,
        base_url: str,
        model: str,
        timeout_seconds: float = 60.0,
        health_timeout_seconds: float = 5.0,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        clean_base = base_url.strip().rstrip("/")
        clean_model = model.strip()
        if not clean_base:
            raise ValueError("AnthropicProvider requires a valid base_url.")
        if api_key is None or not api_key.get_secret_value().strip():
            raise ValueError("AnthropicProvider requires ANTHROPIC_API_KEY.")
        if not clean_model:
            raise ValueError("AnthropicProvider requires ANTHROPIC_MODEL.")

        self._api_key = api_key
        self._base_url = clean_base
        self._model = clean_model
        self._timeout = timeout_seconds
        self._health_timeout = health_timeout_seconds
        self._client = client
        self._capabilities: frozenset[ModelCapability] = frozenset(
            {
                ModelCapability.TEXT_GENERATION,
                ModelCapability.STRUCTURED_GENERATION,
                ModelCapability.CLASSIFICATION,
            }
        )

    def __repr__(self) -> str:
        return f"AnthropicProvider(model={self._model!r}, locality='cloud')"

    @property
    def provider_name(self) -> str:
        return "anthropic"

    @property
    def model_name(self) -> str:
        return self._model

    @property
    def embedding_model_name(self) -> str:
        return ""

    @property
    def is_mock(self) -> bool:
        return False

    @property
    def locality(self) -> ProviderLocality:
        return ProviderLocality.CLOUD

    @property
    def capabilities(self) -> frozenset[ModelCapability]:
        return self._capabilities

    @property
    def descriptor(self) -> ModelDescriptor:
        return ModelDescriptor(
            provider=self.provider_name,
            model=self.model_name,
            locality=self.locality,
            capabilities=self._capabilities,
            is_mock=False,
        )

    def supports(self, capability: ModelCapability) -> bool:
        return capability in self._capabilities

    def _headers(self) -> dict[str, str]:
        return {
            "content-type": "application/json",
            "x-api-key": self._api_key.get_secret_value().strip(),
            "anthropic-version": ANTHROPIC_API_VERSION,
        }

    async def generate_text(
        self,
        system: str,
        messages: list[Message],
        options: GenerateOptions | None = None,
    ) -> str:
        opts = options or GenerateOptions()
        payload: dict[str, Any] = {
            "model": self._model,
            "system": system,
            "max_tokens": opts.max_tokens or DEFAULT_ANTHROPIC_MAX_TOKENS,
            "temperature": opts.temperature,
            "messages": [{"role": m.role, "content": m.content} for m in messages if m.role != "system"],
        }
        body = await self._post_json("/messages", payload, timeout=self._timeout)
        return self._extract_text(body)

    async def generate_structured(
        self,
        output_model: type[ModelT],
        system: str,
        messages: list[Message],
        options: GenerateOptions | None = None,
    ) -> ModelT:
        opts = options or GenerateOptions()
        payload: dict[str, Any] = {
            "model": self._model,
            "system": system,
            "max_tokens": opts.max_tokens or DEFAULT_ANTHROPIC_MAX_TOKENS,
            "temperature": opts.temperature,
            "messages": [{"role": m.role, "content": m.content} for m in messages if m.role != "system"],
            "tools": [
                {
                    "name": _STRUCTURED_TOOL_NAME,
                    "description": f"Return structured output conforming to {output_model.__name__}.",
                    "input_schema": output_model.model_json_schema(),
                }
            ],
            "tool_choice": {"type": "tool", "name": _STRUCTURED_TOOL_NAME},
        }
        body = await self._post_json("/messages", payload, timeout=self._timeout)
        raw_obj, raw_text = self._extract_structured_payload(body)
        if raw_obj is not None:
            try:
                return output_model.model_validate(raw_obj)
            except ValidationError as exc:
                raise StructuredOutputValidationError(
                    raw_output=json.dumps(raw_obj, ensure_ascii=False),
                    validation_error=str(exc),
                ) from exc
        if raw_text is not None:
            try:
                return output_model.model_validate_json(raw_text)
            except ValidationError as exc:
                raise StructuredOutputValidationError(
                    raw_output=raw_text,
                    validation_error=str(exc),
                ) from exc
        raise StructuredOutputValidationError(
            raw_output=json.dumps(body, ensure_ascii=False),
            validation_error="Anthropic response contained neither tool_use input nor JSON text.",
        )

    async def embed_documents(self, texts: list[str]) -> list[list[float]]:
        _ = texts
        raise UnsupportedCapabilityError(
            provider=self.provider_name,
            model=self.model_name,
            capability=ModelCapability.EMBEDDINGS,
        )

    async def embed_with_metadata(self, texts: list[str]) -> EmbeddingResult:
        _ = texts
        raise UnsupportedCapabilityError(
            provider=self.provider_name,
            model=self.model_name,
            capability=ModelCapability.EMBEDDINGS,
        )

    async def classify(
        self,
        text: str,
        labels: list[str],
        *,
        system: str | None = None,
    ) -> ClassificationResult:
        if not labels:
            raise ValueError("labels must be non-empty for classification.")
        sys_prompt = (
            system
            or "Classe strictement le texte fourni dans l'une des étiquettes autorisées."
        )
        parsed = await self.generate_structured(
            _AnthropicClassificationEnvelope,
            sys_prompt,
            [Message(role="user", content=f"Étiquettes : {', '.join(labels)}\n\nTexte :\n{text}")],
        )
        if parsed.label not in labels:
            raise StructuredOutputValidationError(
                raw_output=parsed.model_dump_json(),
                validation_error=f"Label '{parsed.label}' not in allowed labels {labels}.",
            )
        return ClassificationResult(
            label=parsed.label,
            rationale=parsed.rationale,
            provider=self.provider_name,
            model=self.model_name,
            is_mock=False,
        )

    async def rerank(
        self,
        query: str,
        documents: list[str],
        *,
        top_n: int | None = None,
    ) -> RerankResult:
        _ = (query, documents, top_n)
        raise UnsupportedCapabilityError(
            provider=self.provider_name,
            model=self.model_name,
            capability=ModelCapability.RERANKING,
        )

    async def health_check(self) -> ProviderHealth:
        try:
            await self._get_json(f"/models/{self._model}", timeout=self._health_timeout)
        except ProviderAuthenticationError:
            return ProviderHealth(
                healthy=False,
                provider=self.provider_name,
                model=self._model,
                is_mock=False,
                locality=self.locality,
                capabilities=sorted(self._capabilities, key=lambda c: c.value),
                detail="Clé API refusée par Anthropic.",
            )
        except (ProviderTimeoutError, ProviderUnavailableError, ProviderError):
            return ProviderHealth(
                healthy=False,
                provider=self.provider_name,
                model=self._model,
                is_mock=False,
                locality=self.locality,
                capabilities=sorted(self._capabilities, key=lambda c: c.value),
                detail="Anthropic Claude inaccessible ou modèle introuvable.",
            )

        return ProviderHealth(
            healthy=True,
            provider=self.provider_name,
            model=self._model,
            is_mock=False,
            locality=self.locality,
            capabilities=sorted(self._capabilities, key=lambda c: c.value),
            detail="Fournisseur Anthropic Claude opérationnel.",
        )

    def _extract_text(self, body: dict[str, Any]) -> str:
        content = body.get("content")
        if not isinstance(content, list):
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                "Réponse invalide retournée par Anthropic.",
            )
        parts = [
            block["text"]
            for block in content
            if isinstance(block, dict) and block.get("type") == "text" and isinstance(block.get("text"), str)
        ]
        if not parts:
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                "Aucun contenu texte retourné par Anthropic.",
            )
        return "".join(parts)

    def _extract_structured_payload(
        self,
        body: dict[str, Any],
    ) -> tuple[dict[str, Any] | None, str | None]:
        content = body.get("content")
        if not isinstance(content, list):
            return None, None
        for block in content:
            if (
                isinstance(block, dict)
                and block.get("type") == "tool_use"
                and block.get("name") == _STRUCTURED_TOOL_NAME
                and isinstance(block.get("input"), dict)
            ):
                return block["input"], None
        texts = [
            block["text"]
            for block in content
            if isinstance(block, dict) and block.get("type") == "text" and isinstance(block.get("text"), str)
        ]
        return None, "".join(texts) if texts else None

    async def _post_json(
        self,
        path: str,
        payload: dict[str, Any],
        *,
        timeout: float,
    ) -> dict[str, Any]:
        try:
            if self._client is not None:
                response = await self._client.post(
                    f"{self._base_url}{path}",
                    headers=self._headers(),
                    json=payload,
                    timeout=timeout,
                )
            else:
                async with httpx.AsyncClient(timeout=timeout) as client:
                    response = await client.post(
                        f"{self._base_url}{path}",
                        headers=self._headers(),
                        json=payload,
                    )
        except httpx.TimeoutException as exc:
            raise ProviderTimeoutError() from exc
        except httpx.HTTPError as exc:
            raise ProviderUnavailableError() from exc

        return self._handle_response(response)

    async def _get_json(self, path: str, *, timeout: float) -> dict[str, Any]:
        try:
            if self._client is not None:
                response = await self._client.get(
                    f"{self._base_url}{path}",
                    headers=self._headers(),
                    timeout=timeout,
                )
            else:
                async with httpx.AsyncClient(timeout=timeout) as client:
                    response = await client.get(
                        f"{self._base_url}{path}",
                        headers=self._headers(),
                    )
        except httpx.TimeoutException as exc:
            raise ProviderTimeoutError() from exc
        except httpx.HTTPError as exc:
            raise ProviderUnavailableError() from exc

        return self._handle_response(response)

    def _handle_response(self, response: httpx.Response) -> dict[str, Any]:
        if response.status_code in (401, 403):
            raise ProviderAuthenticationError()
        if response.status_code == 429:
            raise ProviderRateLimitError(
                retry_after_seconds=parse_retry_after_header(response.headers.get("Retry-After"))
            )
        if response.status_code >= 500:
            raise ProviderUnavailableError()
        if response.status_code >= 400:
            raise ProviderError(
                "AI_PROVIDER_REQUEST_FAILED",
                f"Anthropic a refusé la requête (HTTP {response.status_code}).",
            )
        try:
            data = response.json()
        except ValueError as exc:
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                "Réponse JSON invalide ou malformée d'Anthropic.",
            ) from exc
        if not isinstance(data, dict):
            raise ProviderError(
                "AI_PROVIDER_INVALID_RESPONSE",
                "Réponse JSON inattendue d'Anthropic.",
            )
        return data
